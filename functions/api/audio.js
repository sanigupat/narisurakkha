const SUPABASE_URL = "https://ojomthmigascxjpkjocg.supabase.co";
const SUPABASE_BUCKET_ENCODED = "SOS%20-audio";
const ALLOWED_ORIGINS = new Set([
  "https://narisurakkha.pages.dev",
  "https://sanigupat.github.io",
]);

export async function onRequest(context) {
  const { request, env } = context;
  const origin = request.headers.get("Origin") || "";
  const corsHeaders = ALLOWED_ORIGINS.has(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "X-NS-Track",
        "Vary": "Origin",
      }
    : {};

  if (request.method === "OPTIONS") {
    if (!ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ ok: false, error: "Forbidden" }, 403);
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405, corsHeaders);
  }

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return jsonResponse({ ok: false, error: "Forbidden" }, 403);
  }

  if (request.headers.get("X-NS-Track") !== "NariSuraksha-Web") {
    return jsonResponse({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  }

  const secretKey = (env.SUPABASE_SECRET_KEY || "").trim();
  if (!secretKey) {
    return jsonResponse({ ok: false, error: "Server not configured" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const deviceId = (url.searchParams.get("id") || "").trim();
  const fileName = (url.searchParams.get("file") || "").trim();

  if (!/^NS-[A-Z0-9-]{8,24}$/.test(deviceId)) {
    return jsonResponse({ ok: false, error: "Invalid id" }, 400, corsHeaders);
  }
  if (!/^SOS_REC_[0-9]{8}_[0-9]{6}\.m4a$/.test(fileName)) {
    return jsonResponse({ ok: false, error: "Invalid file" }, 400, corsHeaders);
  }

  const objectUrl = `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET_ENCODED}/${encodeURIComponent(deviceId)}/${encodeURIComponent(fileName)}`;
  const sbHeaders = { "apikey": secretKey };
  if (secretKey.startsWith("eyJ")) {
    sbHeaders["Authorization"] = "Bearer " + secretKey;
  }

  try {
    const sbRes = await fetch(objectUrl, { method: "GET", headers: sbHeaders });
    if (sbRes.status === 404 || sbRes.status === 400) {
      return jsonResponse({ ok: false, error: "Audio not found" }, 404, corsHeaders);
    }
    if (!sbRes.ok) {
      return jsonResponse({ ok: false, error: "Upstream error" }, 502, corsHeaders);
    }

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
