import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createUpstreamCircuitClient } from "./circuit_breaker.ts";

Deno.test("ASF circuit client calls acquire through service-role RPC", async () => {
  let requestedUrl = "";
  let authorization = "";
  const client = createUpstreamCircuitClient({
    supabaseUrl: "https://project.supabase.co/",
    serviceKey: "service-role-test-key",
    fetcher: async (input, init) => {
      requestedUrl = String(input);
      authorization = new Headers(init?.headers).get("Authorization") || "";
      return Response.json({ allowed: false, probe: false, state: "open", retry_after_ms: 60_000 });
    }
  });
  const result = await client.acquire();
  assertEquals(requestedUrl, "https://project.supabase.co/rest/v1/rpc/verix_asf_circuit_acquire");
  assertEquals(authorization, "Bearer service-role-test-key");
  assertEquals(result.allowed, false);
  assertEquals(result.state, "open");
  assertEquals(result.retry_after_ms, 60_000);
});

Deno.test("ASF circuit client records a failure transition", async () => {
  let requestedUrl = "";
  const client = createUpstreamCircuitClient({
    supabaseUrl: "https://project.supabase.co",
    serviceKey: "service-role-test-key",
    fetcher: async (input) => {
      requestedUrl = String(input);
      return Response.json({ opened: true, state: "open", retry_after_seconds: 60, failures_in_window: 0 });
    }
  });
  const result = await client.recordFailure();
  assertEquals(requestedUrl.endsWith("/verix_asf_circuit_failure"), true);
  assertEquals(result.opened, true);
  assertEquals(result.retry_after_seconds, 60);
});

Deno.test("ASF circuit client closes the circuit after upstream success", async () => {
  const client = createUpstreamCircuitClient({
    supabaseUrl: "https://project.supabase.co",
    serviceKey: "service-role-test-key",
    fetcher: async () => Response.json(true)
  });
  assertEquals(await client.recordSuccess(), true);
});

Deno.test("ASF circuit client rejects a failed state RPC", async () => {
  const client = createUpstreamCircuitClient({
    supabaseUrl: "https://project.supabase.co",
    serviceKey: "service-role-test-key",
    fetcher: async () => new Response("database unavailable", { status: 503 })
  });
  await assertRejects(() => client.acquire(), Error, "HTTP 503");
});
