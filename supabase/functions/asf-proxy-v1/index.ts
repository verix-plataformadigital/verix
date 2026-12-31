import { createUpstreamCircuitClient } from "./circuit_breaker.ts";

const ALLOWED_ORIGINS = new Set([
  "https://verix.vxops.workers.dev",
  "https://verix-plataformadigital.github.io"
]);

function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  const opaqueLocal = !origin || origin === "null";
  return {
    "Access-Control-Allow-Origin": opaqueLocal ? "*" : (ALLOWED_ORIGINS.has(origin) ? origin : ""),
    "Access-Control-Allow-Headers": "content-type,x-verix-build-id,x-verix-client-token",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Expose-Headers": "X-Verix-ASF-Relay, X-Verix-ASF-Latency-Ms, X-Verix-ASF-Body-Kind, X-Verix-ASF-GraphQL-Errors, X-Verix-ASF-Data-Present, X-Verix-ASF-Nodes-Count, X-Verix-ASF-Route, X-Verix-ASF-Proxy-Index, X-Verix-ASF-Proxy-Count, X-Verix-ASF-Circuit, Retry-After",
    "Cache-Control": "no-store, max-age=0",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Frame-Options": "DENY"
  };
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ASF_ORIGIN = "https://ext01.asf.com.pt";
const ASF_PATH = "/api/src/";
const MAX_BODY_BYTES = 16 * 1024;
const UPSTREAM_TIMEOUT_MS = 8000;

const PROXY_USERNAME = Deno.env.get("PROXY_USERNAME") || "";
const PROXY_PASSWORD = Deno.env.get("PROXY_PASSWORD") || "";
const MAX_PROXY_ENDPOINTS = 100;

// Per-isolate round-robin. Each Edge isolate keeps its own cursor.
let proxyCursor = Math.floor(Math.random() * 1_000_000);

// Shared database-backed circuit state prevents concurrent Edge isolates from
// continuing to call an unavailable ASF origin.
const upstreamCircuit = createUpstreamCircuitClient({
  supabaseUrl: SUPABASE_URL,
  serviceKey: SERVICE_KEY,
  timeoutMs: 2500
});

type ProxyEndpoint = {
  url: string;
  host: string;
  port: string;
  transport: "http" | "https" | "socks5";
};

// Webshare plan capacity: up to 100 direct HTTP proxy endpoints.
// 44 verified endpoints were supplied on 2026-12-02; additional endpoints can be added
// to PROXY_URLS, provided the verified 44 remain present. Credentials stay in Supabase secrets.
const DEFAULT_PROXY_ENDPOINTS = [
  "http://104.143.245.248:6488",
  "http://146.103.3.151:7204",
  "http://194.116.250.141:6599",
  "http://92.113.237.228:7312",
  "http://89.43.34.121:6138",
  "http://92.112.85.143:5878",
  "http://92.112.91.155:6390",
  "http://138.128.148.222:6782",
  "http://140.99.199.114:6492",
  "http://45.43.83.222:6505",
  "http://64.137.77.138:5573",
  "http://64.137.95.94:6577",
  "http://104.239.17.150:6216",
  "http://104.253.219.53:6462",
  "http://45.141.81.3:6063",
  "http://104.239.22.78:6456",
  "http://92.113.232.20:7604",
  "http://145.223.41.159:6430",
  "http://82.29.210.188:8031",
  "http://64.137.73.182:5270",
  "http://64.137.93.179:6636",
  "http://45.38.122.39:6947",
  "http://45.141.80.149:5875",
  "http://45.43.191.124:6085",
  "http://45.93.45.206:6391",
  "http://45.95.13.58:5743",
  "http://181.214.37.62:6747",
  "http://45.93.45.30:6215",
  "http://45.93.45.254:6439",
  "http://181.214.37.134:6819",
  "http://181.214.6.6:5191",
  "http://45.93.45.119:6304",
  "http://45.93.45.45:6230",
  "http://45.93.45.56:6241",
  "http://181.214.37.129:6814",
  "http://45.95.13.9:5694",
  "http://45.93.45.5:6190",
  "http://181.214.37.216:6901",
  "http://181.214.37.205:6890",
  "http://181.214.37.252:6937",
  "http://45.95.13.240:5925",
  "http://181.214.37.131:6816",
  "http://181.214.6.184:5369",
  "http://181.214.37.145:6830"
] as const;

const PROXY_URLS_CONFIG = Deno.env.get("PROXY_URLS") || "";
const CONFIGURED_PROXY_ENTRIES = PROXY_URLS_CONFIG.trim()
  ? PROXY_URLS_CONFIG.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean)
  : [];

// The current 44-endpoint Webshare list is the minimum trusted set. An environment
// pool may extend it up to 100 endpoints, but must contain every verified endpoint.
function canonicalProxySet(entries: string[]): string[] {
  try {
    return entries.map(entry => {
      const parsed = new URL(entry);
      if (!["http:", "https:", "socks5:"].includes(parsed.protocol) ||
          !parsed.hostname ||
          parsed.username || parsed.password ||
          parsed.search || parsed.hash ||
          (parsed.pathname !== "/" && parsed.pathname !== "")) {
        return "";
      }
      return parsed.hostname.toLowerCase() + ":" +
        (parsed.port || (parsed.protocol === "https:" ? "443" : "80"));
    }).sort();
  } catch (_) {
    return [];
  }
}

const VERIFIED_PROXY_SET = canonicalProxySet([...DEFAULT_PROXY_ENDPOINTS]);
const CONFIGURED_PROXY_SET = canonicalProxySet(CONFIGURED_PROXY_ENTRIES);
const USE_CONFIGURED_PROXY_POOL =
  CONFIGURED_PROXY_SET.length >= VERIFIED_PROXY_SET.length &&
  CONFIGURED_PROXY_SET.length <= MAX_PROXY_ENDPOINTS &&
  new Set(CONFIGURED_PROXY_SET).size === CONFIGURED_PROXY_SET.length &&
  VERIFIED_PROXY_SET.every(value => CONFIGURED_PROXY_SET.includes(value));
const PROXY_POOL_SOURCE = USE_CONFIGURED_PROXY_POOL
  ? "environment_verified"
  : "webshare_verified_list";

function getProxyPool(): ProxyEndpoint[] {
  const entries = USE_CONFIGURED_PROXY_POOL
    ? CONFIGURED_PROXY_ENTRIES
    : [...DEFAULT_PROXY_ENDPOINTS];

  if (entries.length < VERIFIED_PROXY_SET.length || entries.length > MAX_PROXY_ENDPOINTS) {
    throw new Error("proxy_pool_not_configured");
  }
  if (Boolean(PROXY_USERNAME) !== Boolean(PROXY_PASSWORD)) {
    throw new Error("proxy_credentials_incomplete");
  }

  const parsedPool = entries.map(entry => {
    const parsed = new URL(entry);
    if (!["http:", "https:", "socks5:"].includes(parsed.protocol) ||
        !parsed.hostname ||
        parsed.username || parsed.password ||
        parsed.search || parsed.hash ||
        (parsed.pathname !== "/" && parsed.pathname !== "")) {
      throw new Error("proxy_endpoint_invalid");
    }

    const transport = parsed.protocol.slice(0, -1) as "http" | "https" | "socks5";
    return {
      url: parsed.origin,
      host: parsed.hostname,
      port: parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
      transport
    };
  });

  if (new Set(parsedPool.map(proxy => proxy.host + ":" + proxy.port)).size !== parsedPool.length) {
    throw new Error("proxy_pool_duplicate_endpoints");
  }
  return parsedPool;
}

function nextProxyIndex(poolSize: number): number {
  const index = proxyCursor % poolSize;
  proxyCursor = (proxyCursor + 1) % poolSize;
  return index;
}


function json(data: unknown, status = 200, req?: Request, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(req ? corsHeaders(req) : {}),
      ...extraHeaders
    }
  });
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function normalizePlate(value: unknown): string {
  return cleanText(value, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function validDate(value: unknown): string | null {
  const s = cleanText(value, 10);
  const m = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return s;
}


function sanitizeGraphQLErrorMessage(
  value: unknown,
  plate: string,
  originalPlate: unknown
): string {
  let message = String(value ?? "GraphQL error")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const original = String(originalPlate ?? "").trim().toUpperCase();
  const candidates = new Set([
    plate,
    original,
    original.replace(/[^A-Z0-9]/g, "")
  ]);

  for (const candidate of candidates) {
    if (!candidate) continue;

    const escaped = candidate.replace(
      /[.*+?^\u0024{}()|[\]\\]/g,
      "\\$&"
    );

    message = message.replace(
      new RegExp(escaped, "gi"),
      "[MATRICULA]"
    );
  }

  return message.slice(0, 240);
}

const GATE_SECRET =
  Deno.env.get("VERIX_GATE_SECRET") ||
  Deno.env.get("VERIX_ADMIN_SECRET") ||
  "";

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

function safeEqual(a: string, b: string): boolean {
  a = String(a || "");
  b = String(b || "");
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function base64UrlDecode(value: string): Uint8Array {
  let s = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const binary = atob(s);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function verifyClientToken(
  token: string,
  buildId: string,
  installationId: string,
  origin: string
): Promise<boolean> {
  if (!GATE_SECRET) return false;
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;

  const encoded = parts[1];
  const expectedSignature = await hmacHex(encoded);
  if (!safeEqual(expectedSignature, parts[2])) return false;

  try {
    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(encoded))
    );
    const expectedOrigin = origin || "legacy-local";
    const now = Math.floor(Date.now() / 1000);
    return payload?.scope === "verix-client" &&
      String(payload?.build || "") === buildId &&
      String(payload?.install || "") === installationId &&
      String(payload?.origin || "") === expectedOrigin &&
      Number(payload?.exp || 0) > now &&
      Number(payload?.iat || 0) <= now + 60;
  } catch (_) {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, req);
  }

  const origin = req.headers.get("origin") || "";

  if (!SUPABASE_URL || !SERVICE_KEY) {
    return json({ ok: false, error: "proxy_not_configured" }, 503, req);
  }

  try {
    // The browser Fetch client deliberately uses a text/plain JSON body to
    // avoid a CORS preflight. Accept the signed auth fields from that body,
    // while retaining header support for legacy WinHTTP clients.
    const contentLength = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return json({ ok: false, error: "payload_too_large" }, 413, req);
    }

    let bodyPreview: any = null;
    try {
      const raw = await req.clone().text();
      if (raw && new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
        return json({ ok: false, error: "payload_too_large" }, 413, req);
      }
      bodyPreview = raw ? JSON.parse(raw) : null;
    } catch (_) {}

    const headerBuildId = cleanText(req.headers.get("x-verix-build-id"), 80);
    const bodyBuildId = cleanText(bodyPreview?.buildId, 80);
    const buildId = headerBuildId || bodyBuildId;
    const buildIdSource = headerBuildId ? "header" : (bodyBuildId ? "body" : "missing");
    if (!/^1\.5-sec-(?:\d{8}-[a-z0-9-]{1,20}|[0-9]{1,8}-[a-f0-9]{7,64})$/i.test(buildId)) {
      console.warn("verix_asf_build_rejected", JSON.stringify({
        reason: "invalid_build",
        buildIdSource,
        headerPresent: Boolean(headerBuildId),
        bodyPresent: Boolean(bodyBuildId)
      }));
      return json({ ok: false, error: "invalid_build" }, 403, req);
    }

    const headerToken = cleanText(req.headers.get("x-verix-client-token"), 4096);
    const bodyToken = cleanText(bodyPreview?.clientToken, 4096);
    const token = headerToken || bodyToken;
    const tokenSource = headerToken ? "header" : (bodyToken ? "body" : "missing");
    const installationId = cleanText(bodyPreview?.installationId, 120);
    if (!installationId || !(await verifyClientToken(
      token,
      buildId,
      installationId,
      origin
    ))) {
      console.warn("verix_asf_client_auth_rejected", JSON.stringify({
        reason: installationId ? "invalid_client_token" : "missing_installation_id",
        buildIdSource,
        tokenSource,
        originPresent: Boolean(origin)
      }));
      return json({ ok: false, error: "client_not_authorized" }, 401, req);
    }

    const body = await req.json().catch(() => null);
    if (body && typeof body === "object") {
      // Authentication material is not needed by the ASF request builder.
      delete body.clientToken;
      delete body.buildId;
    }
    const plate = normalizePlate(body?.matricula);
    const date = validDate(body?.date);

    if (!/^[A-Z0-9]{6,8}$/.test(plate)) {
      return json({ ok: false, error: "invalid_plate" }, 400, req);
    }

    if (!date) {
      return json({ ok: false, error: "invalid_date" }, 400, req);
    }

    let proxyPool: ProxyEndpoint[];
    try {
      proxyPool = getProxyPool();
    } catch (error) {
      const reason = String((error as Error)?.message || error);
      console.error("verix_asf_proxy_pool_unavailable", reason);
      return json({
        ok: false,
        error: "proxy_pool_not_configured",
        message: "ASF proxy pool is not configured correctly"
      }, 503, req);
    }

    const proxyIndex = nextProxyIndex(proxyPool.length);
    const selectedProxy = proxyPool[proxyIndex];

    const query =
      'mutation license { mobishoutEntry { noone { entry { licenseNumber(license: "' +
      plate + '", date: "' + date +
      '") { nodes { id entity startDate endDate policy license code logo } } } } } }';

    const url = ASF_ORIGIN + ASF_PATH + "?query=" + encodeURIComponent(query);
    let circuitAdmission;
    try {
      circuitAdmission = await upstreamCircuit.acquire();
    } catch (error) {
      console.error("verix_asf_circuit_state_unavailable", cleanText((error as Error)?.message || error, 180));
      return json({
        ok: false,
        error: "asf_circuit_state_unavailable",
        message: "O controlo de disponibilidade do serviço ASF está temporariamente indisponível. A consulta não foi enviada. Tente novamente mais tarde."
      }, 503, req, {
        "Retry-After": "30",
        "X-Verix-ASF-Circuit": "state-unavailable"
      });
    }
    if (!circuitAdmission.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil(circuitAdmission.retryAfterMs / 1000));
      console.warn("verix_asf_circuit_request_paused", JSON.stringify({
        state: circuitAdmission.state,
        retryAfterSeconds
      }));
      return json({
        ok: false,
        error: "asf_relay_circuit_open",
        message: "O VÉRIX suspendeu temporariamente novas consultas ASF porque o serviço remoto não está a responder de forma estável. Não interprete esta resposta como ausência de seguro. Tente novamente após o período de recuperação.",
        retry_after_seconds: retryAfterSeconds
      }, 503, req, {
        "Retry-After": String(retryAfterSeconds),
        "X-Verix-ASF-Circuit": "open"
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    const started = Date.now();

    let upstreamClient: Deno.HttpClient | undefined;
    try {
      upstreamClient = Deno.createHttpClient({
        proxy: {
          url: selectedProxy.url,
          transport: selectedProxy.transport,
          ...(PROXY_USERNAME && PROXY_PASSWORD
            ? { basicAuth: { username: PROXY_USERNAME, password: PROXY_PASSWORD } }
            : {})
        }
      });

      const upstream = await fetch(url, {
        client: upstreamClient,
        method: "POST",
        headers: {
          "Accept": "application/json, text/plain, */*",
          "Cache-Control": "no-cache",
          "Pragma": "no-cache"
        },
        body: null,
        redirect: "follow",
        signal: controller.signal
      });

      const text = await upstream.text();
      const elapsedMs = Date.now() - started;
      const upstreamContentType = upstream.headers.get("content-type") || "";

      // Never log plates, request URLs, tokens, or the ASF response body.
      console.info("verix_asf_proxy_transport_ok", JSON.stringify({
        proxyPoolSource: PROXY_POOL_SOURCE,
        proxyPoolSize: proxyPool.length,
        proxyIndex: proxyIndex + 1,
        proxyHost: selectedProxy.host,
        upstreamStatus: upstream.status,
        elapsedMs
      }));

      // Diagnostics deliberately exclude the plate, raw body, and insurer/policy fields.
      // This distinguishes GraphQL errors (often HTTP 200) from transport/HTML failures.
      let bodyKind = "json";
      let graphqlErrorCount = 0;
      let graphqlErrorCodes: string[] = [];
      let graphqlErrorDetails: Array<{
        message: string;
        code: string;
        path: Array<string | number>;
      }> = [];
      let hasGraphQLData = false;
      let nodesCount = -1;

      if (!text.trim()) {
        bodyKind = "empty";
      } else {
        try {
          const parsed: any = JSON.parse(text);
          if (parsed && typeof parsed === "object") {
            const errors = Array.isArray(parsed.errors) ? parsed.errors : [];
            graphqlErrorCount = errors.length;
            graphqlErrorCodes = errors.slice(0, 3).map((item: any) => {
              const rawCode = String(item?.extensions?.code || item?.code || "unknown");
              return rawCode.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60) || "unknown";
            });
            graphqlErrorDetails = errors.slice(0, 3).map((item: any) => {
              const rawCode = String(item?.extensions?.code || item?.code || "unknown");
              const code =
                rawCode.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60) ||
                "unknown";

              const path: Array<string | number> = Array.isArray(item?.path)
                ? item.path.slice(0, 8).map((part: unknown) => {
                    if (typeof part === "number" && Number.isFinite(part)) {
                      return part;
                    }
                    return sanitizeGraphQLErrorMessage(
                      part,
                      plate,
                      body?.matricula
                    ).slice(0, 80);
                  })
                : [];

              return {
                message: sanitizeGraphQLErrorMessage(
                  item?.message,
                  plate,
                  body?.matricula
                ),
                code,
                path
              };
            });
            hasGraphQLData = Object.prototype.hasOwnProperty.call(parsed, "data");
            const nodes = parsed?.data?.mobishoutEntry?.noone?.entry?.licenseNumber?.nodes;
            if (Array.isArray(nodes)) nodesCount = nodes.length;
          }
        } catch (_) {
          bodyKind = (/text\/html/i.test(upstreamContentType) || /^(?:<!doctype html|<html\b)/i.test(text.trim()))
            ? "html"
            : "non_json";
        }
      }

      const diagnostic = {
        buildId,
        route: "proxy",
        proxyIndex: proxyIndex + 1,
        proxyHost: selectedProxy.host,
        upstreamStatus: upstream.status,
        elapsedMs,
        contentType: upstreamContentType.split(";")[0].slice(0, 80),
        bodyKind,
        graphqlErrorCount,
        graphqlErrorCodes,
        graphqlErrorDetails,
        hasGraphQLData,
        nodesCount
      };
      const upstreamUnavailable =
        upstream.status === 403 ||
        upstream.status === 429 ||
        upstream.status >= 500 ||
        bodyKind === "html" ||
        (graphqlErrorCount > 0 && !hasGraphQLData);

      if (upstreamUnavailable) {
        try {
          const transition = await upstreamCircuit.recordFailure();
          if (transition.opened) {
            console.warn("verix_asf_circuit_opened", JSON.stringify({
              reason: upstream.status === 403 || upstream.status === 429
                ? "upstream_protection_or_rate_limit"
                : (upstream.status >= 500 ? "upstream_http_5xx" : "upstream_response_invalid"),
              cooldownSeconds: transition.retry_after_seconds
            }));
          }
        } catch (circuitError) {
          console.error("verix_asf_circuit_failure_state_error", cleanText((circuitError as Error)?.message || circuitError, 180));
        }
      }
      } else if (
        upstream.status >= 200 &&
        upstream.status < 300 &&
        bodyKind === "json" &&
        graphqlErrorCount === 0 &&
        hasGraphQLData
      ) {
        try {
          await upstreamCircuit.recordSuccess();
        } catch (circuitError) {
          console.error("verix_asf_circuit_success_state_error", cleanText((circuitError as Error)?.message || circuitError, 180));
        }
      }

      if (upstream.status !== 200 || bodyKind !== "json" || graphqlErrorCount > 0 || !hasGraphQLData) {
        console.warn("verix_asf_upstream_anomaly", JSON.stringify(diagnostic));
      }

      const outHeaders: Record<string, string> = {
        ...corsHeaders(req),
        "Content-Type": upstreamContentType || "application/json; charset=utf-8",
        "X-Verix-ASF-Relay": "1",
        "X-Verix-ASF-Route": "proxy",
        "X-Verix-ASF-Proxy-Index": String(proxyIndex + 1),
        "X-Verix-ASF-Proxy-Count": String(proxyPool.length),
        "X-Verix-ASF-Latency-Ms": String(elapsedMs),
        "X-Verix-ASF-Body-Kind": bodyKind,
        "X-Verix-ASF-GraphQL-Errors": String(graphqlErrorCount),
        "X-Verix-ASF-Data-Present": hasGraphQLData ? "1" : "0",
        "X-Verix-ASF-Nodes-Count": String(nodesCount)
      };

      const retryAfter = upstream.headers.get("retry-after");
      if (retryAfter) outHeaders["Retry-After"] = retryAfter;

      return new Response(text, {
        status: upstream.status,
        headers: outHeaders
      });
    } catch (error) {
      const aborted = (error as Error)?.name === "AbortError";
      const errorName = cleanText((error as Error)?.name || "Error", 80);
      const errorCause = (error as any)?.cause;
      const redactTransportMessage = (value: unknown) => {
        let message = String(value ?? "");
        const marker = "https://ext01.asf.com.pt/api/src/?";
        const markerIndex = message.indexOf(marker);
        if (markerIndex >= 0) {
          const endIndex = message.indexOf(" ", markerIndex);
          message = message.slice(0, markerIndex) + marker + "[REDACTED]" +
            (endIndex >= 0 ? message.slice(endIndex) : "");
        }
        message = message.replace(/(?:license|matricula)\s*[:=]\s*["'][^"']+["']/gi, "license=[REDACTED]");
        return cleanText(message, 220);
      };
      const errorMessage = redactTransportMessage((error as Error)?.message || error);
      const causeName = cleanText(errorCause?.name || "", 80);
      const causeMessage = redactTransportMessage(errorCause?.message || "");
      const diagnosticMessage = [errorMessage, causeMessage].filter(Boolean).join(" | ");
      const proxyRejected = /407|no_proxies_allocated|proxy authentication|proxy auth required|proxy connect/i.test(diagnosticMessage);
      try {
        const transition = await upstreamCircuit.recordFailure();
        if (transition.opened) {
          console.warn("verix_asf_circuit_opened", JSON.stringify({
            reason: proxyRejected ? "proxy_rejected_or_replaced" : (aborted ? "upstream_timeout" : "upstream_network"),
            cooldownSeconds: transition.retry_after_seconds
          }));
        }
      } catch (circuitError) {
        console.error("verix_asf_circuit_failure_state_error", cleanText((circuitError as Error)?.message || circuitError, 180));
      }
      console.error("verix_asf_proxy_transport_failed", JSON.stringify({
        proxyPoolSource: PROXY_POOL_SOURCE,
        proxyIndex: proxyIndex + 1,
        proxyHost: selectedProxy.host,
        proxyPort: selectedProxy.port,
        elapsedMs: Date.now() - started,
        errorName,
        errorMessage,
        causeName,
        causeMessage,
        category: proxyRejected ? "proxy_rejected_or_replaced" : (aborted ? "upstream_timeout" : "upstream_network")
      }));
      return json({
        ok: false,
        error: proxyRejected ? "proxy_rejected_or_replaced" : (aborted ? "upstream_timeout" : "upstream_network"),
        message: proxyRejected
          ? "Webshare rejected this proxy endpoint (407 or no longer allocated)"
          : (aborted ? "ASF upstream timeout" : "ASF upstream network error")
      }, aborted ? 504 : 502, req);
    } finally {
      upstreamClient?.close();
      clearTimeout(timeout);
    }
  } catch (error) {
    console.error(
      "verix_asf_proxy_failed",
      String((error as Error)?.message || error)
    );
    return json({ ok: false, error: "proxy_failed" }, 500, req);
  }
});
