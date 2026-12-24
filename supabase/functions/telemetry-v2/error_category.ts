const ALLOWED_ERROR_CATEGORIES = new Set([
  "http_null","http_400","http_401","http_403","http_404","http_429","http_5xx",
  "security_auth","upstream_timeout","upstream_network","invalid_json","parse_error",
  "rate_limited","network_error","timeout","graphql_error","service_unavailable",
  "empty_response","unknown",
  "asf_pacing_queue_busy","asf_pacing_unavailable","proxy_rejected_or_replaced",
  "graphql_service_unavailable","client_token_rejected","relay_timeout","relay_network",
  "transport_failure","graphql","http_502","http_503","http_504","http_4xx",
  "security_auth_gate_http","security_auth_gate_timeout","security_auth_gate_network",
  "security_auth_build_mismatch","security_auth_invalid_response","security_auth_empty_token",
  "security_auth_unknown","security_auth_client_token_rejected","security_auth_build_not_authorized"
]);
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
/** Convert safe client diagnostics into a small, explicit allow-list. */
export function normalizeErrorCategory(metadata: unknown): string {
  if (!isRecord(metadata)) return "unknown";
  const diagnostic = isRecord(metadata.asfDiagnostic) ? metadata.asfDiagnostic : {};
  const raw = diagnostic.asfErrorType ?? diagnostic.errorType ??
    metadata.asfErrorType ?? metadata.errorType;
  if (typeof raw !== "string" || !raw.trim()) return "unknown";
  const normalized = raw.trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

  if (normalized === "security_auth") {
    const authRaw = diagnostic.asfAuthErrorCode;
    const authCode = typeof authRaw === "string"
      ? authRaw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")
      : "";
    const authMap: Record<string, string> = {
      GATE_HTTP: "security_auth_gate_http",
      GATE_TIMEOUT: "security_auth_gate_timeout",
      GATE_NETWORK: "security_auth_gate_network",
      GATE_BUILD_MISMATCH: "security_auth_build_mismatch",
      GATE_BUILD_NOT_AUTHORIZED: "security_auth_build_not_authorized",
      GATE_INVALID_RESPONSE: "security_auth_invalid_response",
      GATE_EMPTY_TOKEN: "security_auth_empty_token",
      GATE_UNKNOWN: "security_auth_unknown",
      CLIENT_TOKEN_REJECTED: "security_auth_client_token_rejected"
    };
    if (authMap[authCode]) return authMap[authCode];

    // Older clients may omit the symbolic auth code while still reporting an
    // HTTP status or final retry classification. Preserve that evidence.
    const authStatus = Number(diagnostic.asfAuthHttpStatus);
    if (Number.isFinite(authStatus) && authStatus > 0) return "security_auth_gate_http";
    const authAttempts = Array.isArray(diagnostic.asfAuthAttempts) ? diagnostic.asfAuthAttempts : [];
    const lastAttempt = authAttempts.length ? authAttempts[authAttempts.length - 1] : null;
    const lastType = String(lastAttempt?.errorType || "").toUpperCase();
    if (lastType === "GATE_TIMEOUT") return "security_auth_gate_timeout";
    if (lastType === "GATE_NETWORK") return "security_auth_gate_network";
    return "security_auth_unknown";
  }

  // Canonicalize legacy client labels before database aggregation.
  // Older VÉRIX builds emit bare "network" for fetch/network transport failures;
  // that label otherwise fell through to the generic "other" bucket.
  const aliases: Record<string, string> = {
    network: "network_error",
    fetch: "network_error",
    fetch_error: "network_error",
    fetch_failed: "network_error",
    abort: "timeout",
    abort_error: "timeout",
    timeout_error: "timeout",
    transport: "transport_failure"
  };
  const canonical = aliases[normalized] || normalized;
  if (ALLOWED_ERROR_CATEGORIES.has(canonical)) return canonical;
  // Preserve new, sanitized diagnostic categories from the client instead of
  // collapsing them into the unhelpful "other" bucket.
  if (/^(?:http|security_auth|upstream|proxy|relay|asf|graphql|transport|network|timeout|invalid|parse|rate|client_token|gate)_[a-z0-9_]{1,35}$/.test(normalized)) {
    return normalized;
  }
  if (/^http_5[0-9]{2}$/.test(normalized)) return normalized === "http_502" || normalized === "http_503" || normalized === "http_504" ? normalized : "http_5xx";
  if (/^http_4[0-9]{2}$/.test(normalized)) return normalized === "http_429" ? "http_429" : "http_4xx";
  return "other";
}
