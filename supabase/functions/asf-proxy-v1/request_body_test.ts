import { readBoundedJsonBody } from "./request_body.ts";

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + ": expected " + JSON.stringify(expected) +
      ", got " + JSON.stringify(actual));
  }
}

Deno.test("ASF request parser reads a valid JSON object once", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ matricula: "AA-00-AA", installationId: "install-1" }),
  });

  const result = await readBoundedJsonBody(request, 1024);
  assertEqual(result.ok, true, "valid request must be accepted");
  if (result.ok) {
    assertEqual(result.value.matricula, "AA-00-AA", "matricula must be preserved");
    assertEqual(result.value.installationId, "install-1", "installation ID must be preserved");
  }
  assertEqual(request.bodyUsed, true, "accepted request body must be consumed");
});

Deno.test("ASF request parser rejects an oversized declared Content-Length before reading", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "content-length": "9999" },
    body: '{"matricula":"AA"}',
  });

  const result = await readBoundedJsonBody(request, 32);
  assertEqual(result, { ok: false, reason: "payload_too_large" }, "declared oversize must be rejected");
  assertEqual(request.bodyUsed, false, "early rejection must not consume the request body");
});

Deno.test("ASF request parser enforces actual streamed bytes without Content-Length", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    body: new Uint8Array(64),
  });

  const result = await readBoundedJsonBody(request, 16);
  assertEqual(result, { ok: false, reason: "payload_too_large" }, "actual oversize must be rejected");
});

Deno.test("ASF request parser rejects invalid JSON and non-object JSON", async () => {
  const invalid = new Request("https://example.test", {
    method: "POST",
    body: "{invalid",
  });
  const array = new Request("https://example.test", {
    method: "POST",
    body: "[]",
  });

  assertEqual(await readBoundedJsonBody(invalid, 128), {
    ok: false,
    reason: "invalid_json",
  }, "invalid JSON must be rejected");
  assertEqual(await readBoundedJsonBody(array, 128), {
    ok: false,
    reason: "invalid_json",
  }, "array JSON must be rejected");
});
