import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null as { id: string; role: string } | null,
  author: vi.fn(), leg: vi.fn(), transaction: vi.fn(), aircraft: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: state.user }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@tua/db", () => ({ db: {
  user: { findUnique: state.author }, flightLeg: { findUnique: state.leg },
  aircraft: { findUnique: state.aircraft }, $transaction: state.transaction,
}, Prisma: {} }));

import { saveLoadPlan } from "../src/app/[locale]/(app)/flights/[id]/load-plan/actions";
import { createFlight, updateFlight, type FlightFormInput } from "../src/app/[locale]/(app)/schedule/actions";
import type { SaveLoadPlanPayload } from "../src/lib/load-plan-contract";

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "admin", role: "ADMIN" };
  state.author.mockResolvedValue({ id: "admin", active: true });
});

describe("bounded load-plan validation at the action boundary", () => {
  it("returns at most 20 specific field errors without reaching a plan write", async () => {
    const input = {
      legId: "leg", items: new Array(100).fill({}),
      fuel: { density: "0.780", takeoffFuel: "1000", tripFuel: "500", taxiFuel: "100" },
      cockpitCrew: 2, courierCrew: 0, finalize: false,
    } as SaveLoadPlanPayload;
    const result = await saveLoadPlan(input);
    expect(result).toMatchObject({ ok: false, error: "validation" });
    expect(result.violations).toHaveLength(20);
    expect(result.violations![0]?.field).toBe("items.0.position");
    expect(state.leg).not.toHaveBeenCalled();
    expect(state.transaction).not.toHaveBeenCalled();
  });

  it("rejects an overlong list with a single error and no write", async () => {
    const result = await saveLoadPlan({ items: new Array(3000).fill({}) } as SaveLoadPlanPayload);
    expect(result).toMatchObject({ ok: false, error: "validation" });
    expect(result.violations).toHaveLength(1);
    expect(state.leg).not.toHaveBeenCalled();
    expect(state.transaction).not.toHaveBeenCalled();
  });

  it("keeps authentication ahead of input processing", async () => {
    state.user = null;
    const input = { get items() { throw new Error("must not read input"); } } as unknown as SaveLoadPlanPayload;
    expect(await saveLoadPlan(input)).toMatchObject({ error: "unauthorized" });
    expect(state.author).not.toHaveBeenCalled();
  });
});

it.each(["create", "update"])("rejects oversized schedule legs on %s using a translated error key", async (operation) => {
  const input = { legs: new Array(3000).fill({}) } as FlightFormInput;
  const result = operation === "create" ? await createFlight(input) : await updateFlight("flight", input);
  expect(result).toMatchObject({ ok: false, error: "validation" });
  expect(state.aircraft).not.toHaveBeenCalled();
  expect(state.transaction).not.toHaveBeenCalled();
});
