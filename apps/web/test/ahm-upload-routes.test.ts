import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; role: string } | null,
  findUnique: vi.fn(), create: vi.fn(), mkdir: vi.fn(), writeFile: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: state.user }) }));
vi.mock("@tua/db", () => ({
  db: { ahmDocument: { findUnique: state.findUnique } },
  auditedDb: () => ({ ahmDocument: { create: state.create } }),
}));
vi.mock("node:fs/promises", () => ({ mkdir: state.mkdir, writeFile: state.writeFile }));

import { POST as validate } from "../src/app/api/admin/ahm/validate/route";
import { POST as confirm } from "../src/app/api/admin/ahm/confirm/route";
import { MAX_AHM_UPLOAD_BYTES } from "../src/app/api/admin/ahm/_upload-body";

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "admin", role: "ADMIN" };
  state.findUnique.mockResolvedValue(null);
});

describe.each([{ name: "validate", post: validate }, { name: "confirm", post: confirm }])("AHM $name route", ({ post }) => {
  it.each([null, { id: "viewer", role: "VIEWER" }])("checks ADMIN before consuming the request body (%s)", async (user) => {
    state.user = user;
    const request = new Request("http://localhost/upload", { method: "POST", body: "unread" });
    expect((await post(request)).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect(state.findUnique).not.toHaveBeenCalled();
  });

  it("rejects an oversized body without database or filesystem access", async () => {
    const request = new Request("http://localhost/upload", {
      method: "POST", body: "x", headers: { "content-length": String(MAX_AHM_UPLOAD_BYTES + 1) },
    });
    const response = await post(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "uploadTooLarge", allOk: false });
    expect(state.findUnique).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
    expect(state.mkdir).not.toHaveBeenCalled();
    expect(state.writeFile).not.toHaveBeenCalled();
  });

  it("returns a controlled error for malformed multipart", async () => {
    const response = await post(new Request("http://localhost/upload", {
      method: "POST", body: "bad", headers: { "content-type": "multipart/form-data; boundary=x" },
    }));
    expect(response.status).toBe(400);
    expect(state.create).not.toHaveBeenCalled();
    expect(state.writeFile).not.toHaveBeenCalled();
  });
});

it("revalidates oversized collections at confirmation and never persists them", async () => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ aircraftType: "a330-243p2f", edition: "1", revision: "3", effectiveDate: "2026-12-04", approvedBy: "Test" })) form.set(k, v);
  form.set("positions", new File([JSON.stringify({ positions: new Array(3000).fill({}) })], "positions.json"));
  const response = await confirm(new Request("http://localhost/upload", { method: "POST", body: form }));
  expect(response.status).toBe(422);
  const body = await response.json();
  expect(body.results.find((r: { key: string }) => r.key === "positions").error).toContain("exceeds");
  expect(state.create).not.toHaveBeenCalled();
  expect(state.mkdir).not.toHaveBeenCalled();
  expect(state.writeFile).not.toHaveBeenCalled();
});
