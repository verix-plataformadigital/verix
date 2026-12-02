declare const Deno: any;

const GATE_SECRET =
  Deno.env.get("VERIX_GATE_SECRET") ||
  Deno.env.get("VERIX_ADMIN_SECRET") ||
  "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const GATE_RATE_LIMIT = 60;
const GATE_RATE_WINDOW_SECONDS = 60;
const GATE_RATE_WINDOW_MS = GATE_RATE_WINDOW_SECONDS * 1000;
const localGateRateLimits = new Map<string, { startedAt: number; count: number }>();

function getClientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

function consumeLocalGateRateLimit(key: string): boolean {
  const now = Date.now();
  let state = localGateRateLimits.get(key);
  if (!state || now - state.startedAt >= GATE_RATE_WINDOW_MS) {
    state = { startedAt: now, count: 0 };
  }
  if (state.count >= GATE_RATE_LIMIT) {
    localGateRateLimits.set(key, state);
    return false;
  }
  state.count += 1;
  localGateRateLimits.set(key, state);

  if (localGateRateLimits.size > 4096) {
    for (const [candidate, item] of localGateRateLimits) {
      if (now - item.startedAt >= GATE_RATE_WINDOW_MS * 2) {
        localGateRateLimits.delete(candidate);
      }
    }
  }
  return true;
}

async function isBuildRegistered(buildId: string): Promise<"allowed" | "blocked" | "unavailable"> {
  if (!SUPABASE_URL) return "unavailable";

  // Public RPC returns only a boolean; it never exposes registry rows.
  // EXECUTE is explicitly granted to anon/authenticated/service_role.
  const apiKey =
    Deno.env.get("SUPABASE_ANON_KEY") ||
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ||
    SERVICE_KEY;
  if (!apiKey) return "unavailable";

  try {
    const response = await fetch(
      SUPABASE_URL + "/rest/v1/rpc/verix2_is_build_authorized",
      {
        method: "POST",
        headers: {
          apikey: apiKey,
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ p_build_id: buildId }),
        signal: AbortSignal.timeout(2000)
      }
    );

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 160);
      throw new Error("build_registry_rpc_http_" + response.status + " " + detail);
    }

    const result = await response.json();
    if (result === true) return "allowed";
    if (result === false) return "blocked";
    throw new Error("build_registry_rpc_invalid_response");
  } catch (error) {
    console.warn(
      "verix_gate_build_registry_unavailable",
      String((error as Error)?.message || "build_registry_unavailable").slice(0, 180)
    );
    return "unavailable";
  }
}

async function gateRateLimitAllowed(req: Request): Promise<boolean> {
  const ip = getClientIp(req) || "unknown";
  const keyHash = await hmacHex("gate-ip:" + ip);
  const rateKey = "gate:" + keyHash;

  if (SUPABASE_URL && SERVICE_KEY) {
    try {
      const response = await fetch(
        SUPABASE_URL + "/rest/v1/rpc/verix2_consume_rate_limit",
        {
          method: "POST",
          headers: {
            apikey: SERVICE_KEY,
            Authorization: "Bearer " + SERVICE_KEY,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            p_key: rateKey,
            p_limit: GATE_RATE_LIMIT,
            p_window_seconds: GATE_RATE_WINDOW_SECONDS
          }),
          signal: AbortSignal.timeout(1500)
        }
      );
      if (!response.ok) {
        throw new Error("rate_limit_rpc_http_" + response.status);
      }
      const result = await response.json();
      if (typeof result === "boolean") return result;
      if (Array.isArray(result) && typeof result[0] === "boolean") return result[0];
      throw new Error("rate_limit_rpc_invalid_response");
    } catch (error) {
      console.warn(
        "verix_gate_rate_limit_fallback",
        String((error as Error)?.message || "rate_limit_rpc_unavailable").slice(0, 120)
      );
    }
  }

  // Local fallback preserves availability during a brief PostgREST outage.
  // The key is HMACed; raw client IP addresses are never stored or logged.
  return consumeLocalGateRateLimit(rateKey);
}

const ALLOWED_ORIGINS = new Set([
  "https://verix.vxops.workers.dev",
  "https://verix-plataformadigital.github.io",
  "http://localhost",
  "http://127.0.0.1",
  "http://[::1]"
]);

function isSupportedOrigin(origin: string): boolean {
  // O VÉRIX é distribuído como HTML portátil; Chromium serializa file:// como Origin: null.
  // O token continua assinado, curto (15 min) e vinculado exatamente à origem recebida.
  // Nunca refletimos "null" no CORS: a resposta usa wildcard sem credenciais.
  return ALLOWED_ORIGINS.has(origin) || origin === "null";
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hmacHex(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(GATE_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bytes = new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(value)
  ));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

function legacyLocal(req: Request): boolean {
  if (req.headers.get("origin")) return false;
  const ua = req.headers.get("user-agent") || "";
  return /Trident\//i.test(ua) || /MSIE\s/i.test(ua) || /MSHTA/i.test(ua);
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const opaqueLocal = !origin || origin === "null";
  return {
    "Access-Control-Allow-Origin": opaqueLocal ? "*" : (ALLOWED_ORIGINS.has(origin) ? origin : ""),
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Cache-Control": "no-store, max-age=0",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Frame-Options": "DENY"
  };
}

function json(
  data: unknown,
  status: number,
  req: Request,
  extraHeaders: Record<string, string> = {}
) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders
    }
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, req);
  }
  if (!GATE_SECRET) {
    return json({ ok: false, error: "gate_not_configured" }, 503, req);
  }

  const origin = req.headers.get("origin") || "";
  const originCategory = !origin ? "missing" : origin === "null" ? "opaque" : "web";
  const originHost = (() => {
    try { return origin && origin !== "null" ? new URL(origin).host : ""; }
    catch (_) { return "invalid"; }
  })();
  // Do not log request bodies, tokens, matrícula, installation/session/tab identifiers.
  console.log("verix_gate_request_context", JSON.stringify({
    method: req.method,
    originCategory,
    originHost,
    userAgentPresent: Boolean(req.headers.get("user-agent")),
    contentType: (req.headers.get("content-type") || "").split(";")[0],
    secFetchSite: req.headers.get("sec-fetch-site") || "missing"
  }));
  // Aplicação portátil: alguns Chromium em file:// omitem Origin em vez de enviar "null".
  // Só permitimos origem ausente para clientes Chromium conhecidos; origens web explícitas
  // continuam sujeitas à lista permitida e nunca são refletidas indiscriminadamente.
  const ua = req.headers.get("user-agent") || "";
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  const secFetchSite = req.headers.get("sec-fetch-site") || "";
  const portableOriginlessChromium =
    !origin &&
    /(?:Chrome|Chromium|Edg|SamsungBrowser)\//i.test(ua) &&
    !/(?:HeadlessChrome|Google-Read-Aloud|bot|crawler|spider)/i.test(ua);

  // The packaged Windows VÉRIX client uses WinHTTP (ActiveX). WinHTTP sends
  // application/json but may omit both Origin and User-Agent. Accept only this
  // originless native shape; build allowlist, installation identity, global
  // per-IP rate limit and signed 15-minute token checks still apply below.
  const portableOriginlessWinHttp =
    !origin &&
    !ua &&
    contentType.startsWith("application/json") &&
    !secFetchSite;

  if (!(isSupportedOrigin(origin) || legacyLocal(req) ||
        portableOriginlessChromium || portableOriginlessWinHttp)) {
    console.warn("verix_gate_origin_rejected", JSON.stringify({
      originType: origin === "null" ? "opaque" : (origin ? "web" : "missing"),
      origin: origin && origin !== "null" && ALLOWED_ORIGINS.has(origin) ? origin : undefined,
      secFetchSite: req.headers.get("sec-fetch-site") || "not-provided",
      portableWinHttp: portableOriginlessWinHttp,
      userAgentFamily: /Edg\//i.test(req.headers.get("user-agent") || "") ? "Edge" :
        (/Chrome\//i.test(req.headers.get("user-agent") || "") ? "Chrome" :
        (/Firefox\//i.test(req.headers.get("user-agent") || "") ? "Firefox" : "other"))
    }));
    console.warn("verix_gate_denied", JSON.stringify({
      reason: "origin_not_allowed",
      originCategory,
      originHost,
      uaPresent: Boolean(ua),
      uaFamily: /Edg\\//i.test(ua) ? "edge" : /Chrome\\//i.test(ua) ? "chrome" : /Trident\\//i.test(ua) ? "legacy" : "other"
    }));
    return json(
      { ok: false, error: "origin_not_allowed" },
      403,
      req,
      { "X-Verix-Gate-Reason": "origin_not_allowed" }
    );
  }

  if (!(await gateRateLimitAllowed(req))) {
    console.warn("verix_gate_denied", JSON.stringify({
      reason: "rate_limited",
      limit: GATE_RATE_LIMIT,
      windowSeconds: GATE_RATE_WINDOW_SECONDS
    }));
    return json(
      { ok: false, error: "rate_limited", retry_after_seconds: GATE_RATE_WINDOW_SECONDS },
      429,
      req,
      { "Retry-After": String(GATE_RATE_WINDOW_SECONDS), "X-Verix-Gate-Reason": "rate_limited" }
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const buildId = cleanText(body?.build_id, 80);
    const installationId = cleanText(body?.installation_id, 120);
    const sessionId = cleanText(body?.session_id, 120);
    const tabId = cleanText(body?.tab_id, 120);

    if (!/^1\.5-sec-(?:[0-9]{8}-[a-z0-9-]{1,20}|[0-9]{1,8}-[a-f0-9]{7,64})$/i.test(buildId)) {
      return json({ ok: false, error: "invalid_build" }, 400, req);
    }

    const buildStatus = await isBuildRegistered(buildId);
    console.log("verix_gate_build_check", JSON.stringify({
      buildId,
      result: buildStatus
    }));
    if (buildStatus === "blocked") {
      console.warn("verix_gate_denied", JSON.stringify({
        reason: "build_not_authorized",
        buildId
      }));
      return json(
        { ok: false, error: "build_not_authorized" },
        403,
        req,
        { "X-Verix-Gate-Reason": "build_not_authorized" }
      );
    }
    if (buildStatus === "unavailable") {
      return json(
        { ok: false, error: "build_registry_unavailable", retryable: true },
        503,
        req,
        { "Retry-After": "5" }
      );
    }
    if (!installationId || !sessionId || !tabId) {
      return json({ ok: false, error: "invalid_client_identity" }, 400, req);
    }

    const now = Math.floor(Date.now() / 1000);
    const exp = now + 15 * 60;
    const payload = {
      scope: "verix-client",
      build: buildId,
      install: installationId,
      session: sessionId,
      tab: tabId,
      origin: origin || "legacy-local",
      iat: now,
      exp
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const signature = await hmacHex(encoded);
    const token = "v1." + encoded + "." + signature;

    return json({ ok: true, token, expires_in: exp - now, build_id: buildId }, 200, req);
  } catch (_) {
    return json({ ok: false, error: "gate_failed" }, 400, req);
  }
});