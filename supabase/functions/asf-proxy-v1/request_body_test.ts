import { assertEquals } from "jsr:@std/assert@1";
import { readBoundedJsonBody } from "./request_body.ts";

Deno.test("reads a valid JSON object once", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ matricula: "AA-00-AA", installationId: "install-1" }),
  });

  const result = await readBoundedJsonBody(request, 1024);
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals(result.value.matricula, "AA-00-AA");
    assertEquals(result.value.installationId, "install-1");
  }
});

Deno.test("rejects an oversized declared Content-Length before reading", async () => {
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new TextEncoder().encode('{"matricula":"AA"}'));
      controller.close();
    },
  });
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "content-length": "9999" },
    body,
  });

  const result = await readBoundedJsonBody(request, 32);
  assertEquals(result, { ok: false, reason: "payload_too_large" });
  assertEquals(pulls, 0);
});

Deno.test("enforces the actual streamed byte count when Content-Length is absent", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    body: new Uint8Array(64),
  });

  const result = await readBoundedJsonBody(request, 16);
  assertEquals(result, { ok: false, reason: "payload_too_large" });
});

Deno.test("rejects invalid JSON and non-object JSON", async () => {
  const invalid = new Request("https://example.test", {
    method: "POST",
    body: "{invalid",
  });
  const array = new Request("https://example.test", {
    method: "POST",
    body: "[]",
  });

  assertEquals(await readBoundedJsonBody(invalid, 128), {
    ok: false,
    reason: "invalid_json",
  });
  assertEquals(await readBoundedJsonBody(array, 128), {
    ok: false,
    reason: "invalid_json",
  });
});
