export type CircuitAcquireResult = {
  allowed: boolean;
  probe: boolean;
  state: "closed" | "open" | "half_open";
  retry_after_ms: number;
};
export type CircuitFailureResult = {
  opened: boolean;
  state: "closed" | "open";
  retry_after_seconds: number;
  failures_in_window: number;
};
export interface CircuitClientOptions {
  supabaseUrl: string;
  serviceKey: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}
export interface UpstreamCircuitClient {
  acquire(): Promise<CircuitAcquireResult>;
  recordFailure(): Promise<CircuitFailureResult>;
  recordSuccess(): Promise<boolean>;
}
/**
 * Shared PostgreSQL-backed circuit state. All Edge isolates consult the same
 * row via service-role-only RPCs. The caller must fail closed if acquire fails.
 */
export function createUpstreamCircuitClient(options: CircuitClientOptions): UpstreamCircuitClient {
  const baseUrl = String(options.supabaseUrl || "").replace(/\/+$/, "");
  const serviceKey = String(options.serviceKey || "");
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = Math.max(500, Math.min(5_000, options.timeoutMs ?? 2_500));
  if (!baseUrl || !serviceKey) throw new Error("ASF circuit state requires Supabase service credentials");

  async function rpc<T>(name: string): Promise<T> {
    const response = await fetcher(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        "apikey": serviceKey,
        "Authorization": `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Cache-Control": "no-store",
      },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`ASF circuit RPC ${name} returned HTTP ${response.status}`);
    return await response.json() as T;
  }
  return {
    acquire: () => rpc<CircuitAcquireResult>("verix_asf_circuit_acquire"),
    recordFailure: () => rpc<CircuitFailureResult>("verix_asf_circuit_failure"),
    recordSuccess: () => rpc<boolean>("verix_asf_circuit_success"),
  };
}
