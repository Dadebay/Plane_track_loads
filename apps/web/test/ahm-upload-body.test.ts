import { describe, expect, it, vi } from "vitest";
import { MAX_AHM_UPLOAD_BYTES, readUploadFormData } from "../src/app/api/admin/ahm/_upload-body";

describe("bounded multipart body", () => {
  it("parses a normal upload without changing metadata or file bytes", async () => {
    const form = new FormData();
    form.set("revision", "3");
    form.set("positions", new File(['{"positions":[]}'], "positions.json"));
    const result = await readUploadFormData(new Request("http://localhost/upload", { method: "POST", body: form }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.formData.get("revision")).toBe("3");
      expect(await (result.formData.get("positions") as File).text()).toBe('{"positions":[]}');
    }
  });

  it("rejects an oversized Content-Length before reading and cancels the body", async () => {
    const cancel = vi.fn();
    const request = new Request("http://localhost/upload", {
      method: "POST", duplex: "half", body: new ReadableStream({ cancel }),
      headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(MAX_AHM_UPLOAD_BYTES + 1) },
    } as RequestInit);
    expect(await readUploadFormData(request)).toMatchObject({ ok: false, status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([undefined, "1"])("counts actual chunk bytes when Content-Length is %s", async (length) => {
    const cancel = vi.fn();
    let emitted = 0;
    const body = new ReadableStream({
      pull(controller) {
        emitted++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel,
    });
    const headers: Record<string, string> = { "content-type": "multipart/form-data; boundary=x" };
    if (length) headers["content-length"] = length;
    const request = new Request("http://localhost/upload", { method: "POST", body, headers, duplex: "half" } as RequestInit);
    expect(await readUploadFormData(request)).toMatchObject({ ok: false, status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(emitted).toBeLessThanOrEqual(14);
  });

  it("allows a multipart body exactly at the total limit", async () => {
    const head = '--x\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n';
    const tail = '\r\n--x--\r\n';
    const bytes = head + " ".repeat(MAX_AHM_UPLOAD_BYTES - head.length - tail.length) + tail;
    const result = await readUploadFormData(new Request("http://localhost/upload", {
      method: "POST", body: bytes, headers: { "content-type": "multipart/form-data; boundary=x" },
    }));
    expect(result.ok).toBe(true);
  });

  it.each(["application/json", "multipart/form-data; boundary=x"])("returns 400 for malformed %s", async (type) => {
    const request = new Request("http://localhost/upload", { method: "POST", body: "not multipart", headers: { "content-type": type } });
    expect(await readUploadFormData(request)).toMatchObject({ ok: false, status: 400 });
  });
});
