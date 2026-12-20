import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const proxy = readFileSync('supabase/functions/asf-proxy-v1/index.ts', 'utf8');
const app = readFileSync('verix-app.html', 'utf8');
const cleanup = readFileSync('supabase/migrations/20261027192500_remove_asf_global_pacing_queue.sql', 'utf8');

// The ASF relay must forward directly instead of placing requests in a long queue.
assert.doesNotMatch(proxy, /reservarLugarASF|verix_asf_reserve_slot|ASF_GLOBAL_INTERVAL_MS/);
assert.match(proxy, /const url = ASF_ORIGIN \+ ASF_PATH \+ "\?query=" \+ encodeURIComponent\(query\)/);
assert.match(proxy, /method: "POST"/);

// A client timeout must not be extended to the former 130 s queue window.
assert.match(app, /const ASF_TIMEOUT_MS = 15000;/);
assert.doesNotMatch(app, /const ASF_TIMEOUT_MS = 148000/);
assert.doesNotMatch(app, /if \(type === 'asf_pacing_queue_busy'\) return true/);

// Remove the database scheduler created by the temporary queue experiment.
assert.match(cleanup, /DROP FUNCTION IF EXISTS public\.verix_asf_reserve_slot\(integer, integer\)/);
assert.match(cleanup, /DROP TABLE IF EXISTS public\.verix_asf_pacing_state/);

// Keep the deployed Webshare pool explicit and free of duplicate endpoints.
const endpointBlock = proxy.match(/const DEFAULT_PROXY_ENDPOINTS = \\[([\\s\\S]*?)\\] as const;/)?.[1];
assert.ok(endpointBlock, 'ASF proxy endpoint list must exist');
const endpoints = [...endpointBlock.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
assert.equal(endpoints.length, 26, 'ASF proxy pool must match the current 26-endpoint inventory');
assert.equal(new Set(endpoints).size, endpoints.length, 'ASF proxy endpoints must be unique');
for (const endpoint of endpoints) {
  const parsed = new URL(endpoint);
  assert.ok(['http:', 'https:'].includes(parsed.protocol), `Unsupported proxy protocol: ${parsed.protocol}`);
  assert.ok(parsed.hostname && parsed.port, 'Every proxy endpoint must include a host and port');
}

// The Deno client must be released after each request; an isolate-level client
// cache showed no reuse in production and would retain unused connection resources.
assert.match(proxy, /upstreamClient = Deno\\.createHttpClient\\(/);
assert.match(proxy, /upstreamClient\\?\\.close\\(\\);/);
assert.doesNotMatch(proxy, /proxyHttpClientCache|getProxyHttpClient|upstreamClientCacheHit/);

console.log('ASF no-queue and proxy-pool contract passed.');
