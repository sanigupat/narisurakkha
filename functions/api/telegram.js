const MAX_REQ = 10;
const WINDOW_SEC = 60;
const memRates = new Map();

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const clientIp = getClientIp(request);
  if (await isRateLimited(env, clientIp)) {
    return jsonResponse({ ok: false, error: "Too many requests" }, 429, {
      "Retry-After": String(WINDOW_SEC),
    });
  }

  try {
    const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
    const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
    if (!token || !chatId) {
      return jsonResponse({ ok: false, error: "Server not configured" }, 500);
    }

    if (request.headers.get("X-NS-App") !== "NariSuraksha") {
      return jsonResponse({ ok: false, error: "Forbidden" }, 403);
    }

    const body = await request.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) {
      return jsonResponse({ ok: false, error: "Empty message" }, 400);
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 3900),
        disable_web_page_preview: true,
      }),
    });

    if (!tgRes.ok) {
      return jsonResponse({ ok: false, error: "Upstream error" }, 502);
    }

    return jsonResponse({ ok: true }, 200);
  } catch {
    return jsonResponse({ ok: false, error: "Internal error" }, 500);
  }
}

function getClientIp(request) {
  const cfIp = (request.headers.get("CF-Connecting-IP") || "").trim();
  if (cfIp) return cfIp;
  const xff = (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
  return xff || "unknown";
}

async function isRateLimited(env, ip) {
  const now = Date.now();
  const kv = env.NS_LOCK_KV;
  if (kv) {
    try {
      const key = `tg_rate:${ip}`;
      const prev = parseInt((await kv.get(key)) || "0", 10) || 0;
      if (prev >= MAX_REQ) return true;
      await kv.put(key, String(prev + 1), { expirationTtl: WINDOW_SEC });
      return false;
    } catch {}
  }
  const rec = memRates.get(ip);
  if (!rec || rec.exp <= now) {
    memRates.set(ip, { count: 1, exp: now + WINDOW_SEC * 1000 });
    return false;
  }
  if (rec.count >= MAX_REQ) return true;
  rec.count += 1;
  return false;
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
