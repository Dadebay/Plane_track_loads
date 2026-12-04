export const MAX_AHM_FILE_BYTES = 1024 * 1024;
// Eleven JSON files plus multipart headers and the revision metadata.
export const MAX_AHM_UPLOAD_BYTES = 12 * MAX_AHM_FILE_BYTES;

type UploadBodyResult =
  | { ok: true; formData: FormData }
  | { ok: false; status: 400 | 413; error: string };

/** Bound the stream before formData() allocates files, even without Content-Length. */
export async function readUploadFormData(request: Request): Promise<UploadBodyResult> {
  const tooLarge = { ok: false, status: 413, error: "uploadTooLarge" } as const;
  const invalid = { ok: false, status: 400, error: "invalidMultipart" } as const;
  const length = request.headers.get("content-length");
  if (length && /^\d+$/.test(length) && Number(length) > MAX_AHM_UPLOAD_BYTES) {
    await request.body?.cancel().catch(() => undefined);
    return tooLarge;
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;") || !request.body) return invalid;

  const reader = request.body.getReader();
  let bytes = new Uint8Array(64 * 1024);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > MAX_AHM_UPLOAD_BYTES) {
        await reader.cancel().catch(() => undefined);
        return tooLarge;
      }
      // Do not retain one object per chunk: slow, tiny chunks must also use
      // bounded memory. Grow the byte buffer only as the upload needs it.
      if (nextSize > bytes.length) {
        const grown = new Uint8Array(Math.min(MAX_AHM_UPLOAD_BYTES, Math.max(nextSize, bytes.length * 2)));
        grown.set(bytes.subarray(0, size));
        bytes = grown;
      }
      bytes.set(value, size);
      size = nextSize;
    }
    const formData = await new Response(bytes.subarray(0, size), { headers: { "content-type": contentType } }).formData();
    return { ok: true, formData };
  } catch {
    return invalid;
  } finally {
    reader.releaseLock();
  }
}
