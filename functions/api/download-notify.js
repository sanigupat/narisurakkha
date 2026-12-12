const WINDOW_SEC = 120;
const memRates = new Map();

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  const origin = (request.headers.get("Origin") || request.headers.get("Referer") || "").toLowerCase();
  const allowed = (
    origin === "https://narisuraksha.pages.dev" ||
    origin.startsWith("https://narisuraksha.pages.dev/") ||
    origin === "https://narisurakkha.pages.dev" ||
    origin.startsWith("https://narisurakkha.pages.dev/")
  );
  if (!allowed) {
    return json({ ok: false, error: "Forbidden" }, 403);
  }

  const ua = request.headers.get("User-Agent") || "";
  if (/bot|crawler|spider|lighthouse|pagespeed|headless|curl|wget/i.test(ua)) {
    return json({ ok: true, skipped: "bot" }, 200);
  }

  const ip = (request.headers.get("CF-Connecting-IP") || "unknown").trim();
  if (await isRateLimited(env, ip)) {
    return json({ ok: true, skipped: "cooldown" }, 200);
  }

  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) {
    return json({ ok: false, error: "Server not configured" }, 500);
  }

  const body = await request.json().catch(() => ({}));
  const rawVer = typeof body?.version === "string" ? body.version.trim() : "";
  const version = /^v?[0-9.]{1,12}$/i.test(rawVer) ? rawVer : "Latest";

  const device = /android/i.test(ua) ? "Android"
    : /iphone|ipad|ipod/i.test(ua) ? "iOS"
    : /windows/i.test(ua) ? "Windows"
    : /mac os|macintosh/i.test(ua) ? "Mac"
    : /linux/i.test(ua) ? "Linux"
    : "Unknown";

  const cf = request.cf || {};
  const location = [cf.city, cf.region, cf.country].filter(Boolean).join(", ") || "Unknown";

  const istTime = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date());

  const msg = [
    "📥 New APK Download!",
    `📦 Version: ${version}`,
    `📱 Device: ${device}`,
    `📍 Location: ${location}`,
    `🕒 Time (IST): ${istTime}`,
  ].join("\n");

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: msg,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) return json({ ok: false }, 502);
    return json({ ok: true }, 200);
  } catch {
    return json({ ok: false }, 500);
  }
}

async function isRateLimited(env, ip) {
  const now = Date.now();
  const kv = env.NS_LOCK_KV;
  if (kv) {
    try {
      const key = `dl_notify:${ip}`;
      if (await kv.get(key)) return true;
      await kv.put(key, "1", { expirationTtl: WINDOW_SEC });
      return false;
    } catch {}
  }
  const exp = memRates.get(ip) || 0;
  if (exp > now) return true;
  memRates.set(ip, now + WINDOW_SEC * 1000);
  return false;
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
