import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@tua/db";
import type { LoadsheetInput } from "@tua/documents";
import { t5697Input, t5697LoadItems } from "../../../packages/wnb-core/test/fixtures/t5697";

const state = vi.hoisted(() => ({
  user: null as { id: string; role: "ADMIN"; stationId: string } | null,
  printed: [] as LoadsheetInput[],
}));

vi.mock("@/auth", () => ({ auth: async () => ({ user: state.user }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@tua/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tua/documents")>();
  return {
    ...actual,
    renderLoadsheetPdf: async (input: LoadsheetInput) => {
      state.printed.push(input);
      return Buffer.from(JSON.stringify(input));
    },
  };
});
vi.mock("@/lib/document-storage", () => ({
  storeDocument: async (type: string, legId: string, edition: number, buffer: Buffer) => ({
    pdfPath: `${type}/${legId}/ed${edition}.pdf`,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  }),
}));

import { saveLoadPlan } from "../src/app/[locale]/(app)/flights/[id]/load-plan/actions";
import { generateLoadsheet } from "../src/app/[locale]/(app)/documents/actions";

let legId: string;

beforeAll(async () => {
  const runId = randomBytes(6).toString("hex");
  const station = await db.station.upsert({
    where: { iata: "ASB" },
    create: { iata: "ASB", icao: "UTAA", name: "Ashgabat", timezone: "Asia/Ashgabat" },
    update: {},
  });
  const user = await db.user.create({
    data: { email: `lmc-${runId}@test.local`, name: "LMC Test", role: "ADMIN", stationId: station.id, passwordHash: "x" },
  });
  state.user = { id: user.id, role: "ADMIN", stationId: station.id };
  const aircraft = await db.aircraft.upsert({
    where: { registration: "EZ-F429" },
    create: { registration: "EZ-F429", type: "Airbus A330-243 P2F", ahmDataRef: "a330-243p2f/ed1-rev2" },
    update: {},
  });
  await db.ahmDocument.upsert({
    where: { aircraftType_edition_revision: { aircraftType: "a330-243p2f", edition: 1, revision: 2 } },
    create: { aircraftType: "a330-243p2f", edition: 1, revision: 2, effectiveDate: new Date("2025-06-10"), dataPath: "a330-243p2f/ed1-rev2", approvedBy: "Test" },
    update: {},
  });
  const flight = await db.flight.create({
    data: { flightNo: `LMC${runId}`, date: new Date("2026-12-04"), serviceType: "CARGO", aircraftId: aircraft.id },
  });
  const leg = await db.flightLeg.create({
    data: { flightId: flight.id, seq: 1, fromStationId: station.id, toStationId: station.id, stdDep: new Date("2026-12-04T10:00:00Z"), staArr: new Date("2026-12-04T16:00:00Z") },
  });
  legId = leg.id;
});

afterAll(async () => { await db.$disconnect(); });

it("keeps the first finalized baseline across drafts and multiple superseding plans", async () => {
  const input = {
    legId,
    items: t5697LoadItems.map((item) => ({ ...item })),
    fuel: { ...t5697Input.fuel, refuelMode: "MANUAL" as const, allocations: [] },
    cockpitCrew: 2,
    courierCrew: 3,
    finalize: false,
  };

  // An earlier draft is not the baseline of the originally issued sheet.
  input.items[0]!.weight = "1077";
  expect(await saveLoadPlan(input)).toMatchObject({ ok: true, version: 1 });
  input.items[0]!.weight = "1177";
  input.finalize = true;
  expect(await saveLoadPlan(input)).toMatchObject({ ok: true, version: 2 });
  expect(await generateLoadsheet({ legId })).toMatchObject({ ok: true });
  const baseline = state.printed[0]!;
  expect(baseline.lastMinuteChanges).toEqual([]);

  // Merely saving a new draft already retires the previous finalized plan.
  input.finalize = false;
  input.items[0]!.weight = "1227";
  expect(await saveLoadPlan(input)).toMatchObject({ ok: true, version: 3 });

  input.finalize = true;
  for (const [weight, version, delta] of [["1277", 4, "100"], ["1327", 5, "150"]] as const) {
    input.items[0]!.weight = weight;
    expect(await saveLoadPlan(input)).toMatchObject({ ok: true, version });
    expect(await generateLoadsheet({ legId })).toMatchObject({ ok: true });
    const printed = state.printed.at(-1)!;
    expect(printed.lastMinuteChanges).toEqual([{ position: "LL", weightDelta: delta }]);
    expect(printed.underloadBeforeLmc).toBe(baseline.underloadBeforeLmc);
  }
});
