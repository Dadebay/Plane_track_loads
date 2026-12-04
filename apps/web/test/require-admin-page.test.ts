import { beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn(() => { throw new Error("redirect"); }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "ru" }));
vi.mock("@/i18n/navigation", () => ({ redirect }));

import { requireAdminPage } from "../src/lib/require-admin-page";

beforeEach(() => { vi.clearAllMocks(); });

it("allows an administrator", async () => {
  auth.mockResolvedValue({ user: { role: "ADMIN" } });
  await expect(requireAdminPage()).resolves.toBeUndefined();
  expect(redirect).not.toHaveBeenCalled();
});

it.each([null, { message: "Configuration error" }])("rejects an absent or malformed session: %j", async (session) => {
  auth.mockResolvedValue(session);
  await expect(requireAdminPage()).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith({ href: "/login", locale: "ru" });
});

it.each(["LOAD_CONTROLLER", "CHECKER", "RAMP", "VIEWER"])("rejects the %s role", async (role) => {
  auth.mockResolvedValue({ user: { role } });
  await expect(requireAdminPage()).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith({ href: "/flights", locale: "ru" });
});
