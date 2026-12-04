import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { REQUIRED_FILES, validateUploadFiles } from "../src/app/api/admin/ahm/_shared";
import { MAX_AHM_FILE_BYTES } from "../src/app/api/admin/ahm/_upload-body";

describe("AHM upload resource limits", () => {
  it("rejects an oversized JSON file without reading its contents", async () => {
    const form = new FormData();
    form.set("positions", new File([" ".repeat(1024 * 1024 + 1)], "positions.json"));
    const file = form.get("positions") as File;
    const read = vi.spyOn(file, "text");
    const result = await validateUploadFiles(form);
    expect(result.allOk).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects a large malformed collection without serializing thousands of Zod issues", async () => {
    const form = new FormData();
    form.set("positions", new File([JSON.stringify({ positions: Array.from({ length: 3000 }, () => ({})) })], "positions.json"));
    const result = await validateUploadFiles(form);
    const error = result.results.find((r) => r.key === "positions")?.error;
    expect(error).toBeDefined();
    expect(error!.length).toBeLessThan(500);
  });

  it("accepts a file exactly at the byte limit", async () => {
    const data = readFileSync(new URL("../../../packages/ahm-data/data/a330-243p2f/ed1-rev2/positions.json", import.meta.url), "utf8");
    const form = new FormData();
    form.set("positions", new File([data, " ".repeat(MAX_AHM_FILE_BYTES - Buffer.byteLength(data))], "positions.json"));
    const result = await validateUploadFiles(form);
    expect(result.results.find((r) => r.key === "positions")?.ok).toBe(true);
  });

  it.each([0, 2])("keeps all required files in the real Rev.%i dataset valid", async (revision) => {
    const form = new FormData();
    for (const spec of REQUIRED_FILES) {
      const data = readFileSync(new URL(`../../../packages/ahm-data/data/a330-243p2f/ed1-rev${revision}/${spec.filename}`, import.meta.url));
      form.set(spec.key, new File([data], spec.filename));
    }
    const result = await validateUploadFiles(form);
    expect(result.results).toHaveLength(REQUIRED_FILES.length);
    expect(result.results.filter((r) => !r.ok)).toEqual([]);
    expect(result.allOk).toBe(true);
    expect(result.parsedByKey.size).toBe(REQUIRED_FILES.length);
  });

  it("shares the 20-detail budget across files and keeps every file result", async () => {
    const form = new FormData();
    for (const spec of REQUIRED_FILES) form.set(spec.key, new File(["{}"], spec.filename));
    form.set("positions", new File([JSON.stringify({ positions: Array.from({ length: 100 }, () => ({})) })], "positions.json"));
    const result = await validateUploadFiles(form);
    expect(result.allOk).toBe(false);
    expect(result.results).toHaveLength(REQUIRED_FILES.length);
    const details = result.results.flatMap((r) => (r.error ?? "").split("\n")).filter((s) => s.includes(": "));
    expect(details).toHaveLength(20);
    expect(JSON.stringify(result.results).length).toBeLessThan(15000);
    expect(result.results[0]?.error).toContain("Required");
  });

  it("bounds parser errors for invalid JSON and retains missing-file results", async () => {
    const form = new FormData();
    form.set("positions", new File(["x".repeat(10000)], "positions.json"));
    const result = await validateUploadFiles(form);
    expect(result.results.find((r) => r.key === "positions")?.error?.length).toBeLessThanOrEqual(300);
    expect(result.results.find((r) => r.key === "aircraft")?.error).toBe("missingFile");
  });
});
