export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  try {
    const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
    const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
    if (!token || !chatId) {
      return jsonResponse({ ok: false, error: "Server not configured", keys: Object.keys(env || {}) }, 500);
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

function jsonResponse(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
