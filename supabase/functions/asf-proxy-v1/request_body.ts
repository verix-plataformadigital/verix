export type BoundedJsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: "payload_too_large" | "invalid_json" };

/**
 * Read a JSON request exactly once and enforce the byte limit while streaming.
 * Content-Length is only an early rejection hint; the stream is always bounded
 * independently because clients may omit or misstate that header.
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedJsonBodyResult> {
  const limit = Math.max(1, Math.floor(Number(maxBytes) || 0));
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null && /^\d+$/.test(contentLength.trim())) {
    if (Number(contentLength) > limit) {
      return { ok: false, reason: "payload_too_large" };
    }
  }

  if (!request.body) {
    return { ok: false, reason: "invalid_json" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (!part.value) continue;

      totalBytes += part.value.byteLength;
      if (totalBytes > limit) {
        try {
          await reader.cancel();
        } catch {
          // The size limit still applies even if the upstream stream cannot cancel.
        }
        return { ok: false, reason: "payload_too_large" };
      }
      chunks.push(part.value);
    }
  } catch {
    return { ok: false, reason: "invalid_json" };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore a released/cancelled stream reader.
    }
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "invalid_json" };
    }
    return {
      ok: true,
      value: parsed as Record<string, unknown>,
    };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}
