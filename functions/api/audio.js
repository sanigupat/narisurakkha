const SUPABASE_URL = "https://ojomthmigascxjpkjocg.supabase.co";
const SUPABASE_BUCKET_ENCODED = "SOS%20-audio";
const ALLOWED_ORIGINS = new Set([
  "https://narisurakkha.pages.dev",
  "https://narisuraksha.pages.dev",
  "https://sanigupat.github.io",
]);

const MAX_STRIKES = 3;
const STRIKE_WINDOW_SEC = 15 * 60;
const BAN_DURATION_SEC = 6 * 60 * 60;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const memStrikes = new Map();
const memBans = new Map();

export async function onRequest(context) {
  const { request, env, waitUntil } = context;
  const origin = request.headers.get("Origin") || "";
  const corsHeaders = ALLOWED_ORIGINS.has(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "X-NS-Track, X-NS-App, Content-Type",
        "Vary": "Origin",
      }
    : {};

  if (request.method === "OPTIONS") {
    if (!ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ ok: false, error: "Forbidden" }, 403);
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const clientIp = getClientIp(request);
  const country = request.headers.get("CF-IPCountry") || "UNKNOWN";

  if (await isIpBanned(env, clientIp)) {
    return jsonResponse(
      { ok: false, error: "Blocked due to repeated invalid attempts" },
      429,
      { ...corsHeaders, "Retry-After": String(BAN_DURATION_SEC) }
    );
  }

  const method = request.method;
  if (method !== "GET" && method !== "POST") {
    await recordStrike(env, waitUntil, clientIp, country, `BAD_METHOD:${method}`, "-");
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405, corsHeaders);
  }

  const secretKey = (env.SUPABASE_SECRET_KEY || "").trim();
  if (!secretKey) {
    return jsonResponse({ ok: false, error: "Server not configured" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const deviceId = (url.searchParams.get("id") || "").trim();
  const fileName = (url.searchParams.get("file") || "").trim();

  if (method === "GET") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      await recordStrike(env, waitUntil, clientIp, country, `BAD_ORIGIN:${origin}`, deviceId || "-");
      return jsonResponse({ ok: false, error: "Forbidden" }, 403);
    }
    if (request.headers.get("X-NS-Track") !== "NariSuraksha-Web") {
      await recordStrike(env, waitUntil, clientIp, country, "BAD_WEB_HEADER", deviceId || "-");
      return jsonResponse({ ok: false, error: "Forbidden" }, 403, corsHeaders);
    }
  } else {
    if (request.headers.get("X-NS-App") !== "NariSuraksha") {
      await recordStrike(env, waitUntil, clientIp, country, "BAD_APP_HEADER", deviceId || "-");
      return jsonResponse({ ok: false, error: "Forbidden" }, 403, corsHeaders);
    }
  }

  if (!/^NS-[A-Z0-9-]{8,24}$/.test(deviceId)) {
    await recordStrike(env, waitUntil, clientIp, country, "INVALID_ID", deviceId.slice(0, 32) || "-");
    return jsonResponse({ ok: false, error: "Invalid id" }, 400, corsHeaders);
  }

  if (!/^[A-Za-z0-9_-]{4,80}\.m4a$/.test(fileName)) {
    await recordStrike(env, waitUntil, clientIp, country, "INVALID_FILE", fileName.slice(0, 40) || "-");
    return jsonResponse({ ok: false, error: "Invalid file" }, 400, corsHeaders);
  }

  const objectUrl = `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET_ENCODED}/${encodeURIComponent(deviceId)}/${encodeURIComponent(fileName)}`;
  const sbHeaders = { "apikey": secretKey };
  if (secretKey.startsWith("eyJ")) {
    sbHeaders["Authorization"] = "Bearer " + secretKey;
  }

  if (method === "POST") {
    try {
      const audioBuffer = await request.arrayBuffer();
      if (!audioBuffer || audioBuffer.byteLength === 0) {
        return jsonResponse({ ok: false, error: "Empty audio body" }, 400, corsHeaders);
      }
      if (audioBuffer.byteLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ ok: false, error: "Audio file too large" }, 413, corsHeaders);
      }

      const uploadHeaders = {
        ...sbHeaders,
        "Content-Type": request.headers.get("Content-Type") || "audio/mp4",
        "x-upsert": "true",
      };

      const sbRes = await fetch(objectUrl, {
        method: "POST",
        headers: uploadHeaders,
        body: audioBuffer,
      });

      if (sbRes.ok || sbRes.status === 409) {
        await clearStrikes(env, clientIp);
        return jsonResponse(
          { ok: true, path: `${deviceId}/${fileName}` },
          200,
          corsHeaders
        );
      }

      const errText = await sbRes.text().catch(() => "");
      if (errText.toLowerCase().includes("already exists")) {
        await clearStrikes(env, clientIp);
        return jsonResponse(
          { ok: true, path: `${deviceId}/${fileName}`, duplicate: true },
          200,
          corsHeaders
        );
      }

      return jsonResponse({ ok: false, error: "Upstream upload error" }, 502, corsHeaders);
    } catch {
      return jsonResponse({ ok: false, error: "Upload internal error" }, 500, corsHeaders);
    }
  }

  try {
    const sbRes = await fetch(objectUrl, { method: "GET", headers: sbHeaders });
    if (sbRes.status === 404 || sbRes.status === 400) {
      await recordStrike(env, waitUntil, clientIp, country, "AUDIO_NOT_FOUND", `${deviceId}/${fileName}`);
      return jsonResponse({ ok: false, error: "Audio not found" }, 404, corsHeaders);
    }
    if (!sbRes.ok) {
      return jsonResponse({ ok: false, error: "Upstream error" }, 502, corsHeaders);
    }

    await clearStrikes(env, clientIp);
    return new Response(sbRes.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "audio/mp4",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return jsonResponse({ ok: false, error: "Internal error" }, 500, corsHeaders);
  }
}

function getClientIp(request) {
  const cfIp = (request.headers.get("CF-Connecting-IP") || "").trim();
  if (cfIp) return cfIp;
  const xff = (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
  return xff || "unknown";
}

async function isIpBanned(env, ip) {
  const now = Date.now();
  const kv = env.NS_LOCK_KV;
  if (kv) {
    try {
      const val = await kv.get(`ban:${ip}`);
      return val !== null;
    } catch {}
  }
  const exp = memBans.get(ip);
  if (exp && exp > now) return true;
  if (exp) memBans.delete(ip);
  return false;
}

async function recordStrike(env, waitUntil, ip, country, reason, target) {
  const now = Date.now();
  const kv = env.NS_LOCK_KV;
  let count = 0;

  if (kv) {
    try {
      const raw = await kv.get(`strike:${ip}`);
      count = (parseInt(raw || "0", 10) || 0) + 1;
      if (count >= MAX_STRIKES) {
        await kv.put(`ban:${ip}`, JSON.stringify({ reason, at: now }), {
          expirationTtl: BAN_DURATION_SEC,
        });
        await kv.delete(`strike:${ip}`);
      } else {
        await kv.put(`strike:${ip}`, String(count), {
          expirationTtl: STRIKE_WINDOW_SEC,
        });
      }
    } catch {
      count = bumpMemStrike(ip, now);
    }
  } else {
    count = bumpMemStrike(ip, now);
  }

  if (count >= MAX_STRIKES) {
    const alertTask = sendTelegramAlert(env, ip, country, reason, target);
    if (typeof waitUntil === "function") {
      waitUntil(alertTask);
    } else {
      await alertTask;
    }
  }
}

function bumpMemStrike(ip, now) {
  const rec = memStrikes.get(ip);
  const count = rec && rec.exp > now ? rec.count + 1 : 1;
  if (count >= MAX_STRIKES) {
    memBans.set(ip, now + BAN_DURATION_SEC * 1000);
    memStrikes.delete(ip);
  } else {
    memStrikes.set(ip, { count, exp: now + STRIKE_WINDOW_SEC * 1000 });
  }
  return count;
}

async function clearStrikes(env, ip) {
  memStrikes.delete(ip);
  const kv = env.NS_LOCK_KV;
  if (kv) {
    try {
      await kv.delete(`strike:${ip}`);
    } catch {}
  }
}

async function sendTelegramAlert(env, ip, country, reason, target) {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) return;

  const text = [
    "🚨 Nari Suraksha Security Alert",
    `Action: IP Blocked (${BAN_DURATION_SEC / 3600}h)`,
    `IP: ${ip} (${country})`,
    `Reason: ${reason}`,
    `Target: ${target}`,
    `Time (UTC): ${new Date().toISOString()}`,
  ].join("\n");

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
  } catch {}
}

function jsonResponse(data, status, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...extraHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
