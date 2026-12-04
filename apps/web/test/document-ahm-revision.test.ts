import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, Prisma } from "@tua/db";
import { calculateWnb } from "@tua/wnb-core";
import { loadAhmData } from "@tua/ahm-data";
import type { EnvInput, LoadsheetInput } from "@tua/documents";
import { t5692Input } from "../../../packages/wnb-core/test/fixtures/t5692";

const state = vi.hoisted(() => ({
  user: null as { id: string; role: "ADMIN" } | null,
  loadsheet: null as LoadsheetInput | null,
  envelope: null as EnvInput | null,
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: state.user }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@tua/documents", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tua/documents")>(),
  renderLoadsheetPdf: async (input: LoadsheetInput) => {
    state.loadsheet = input;
    return Buffer.from(`LS${JSON.stringify(input)}`);
  },
  renderEnvPdf: async (input: EnvInput) => {
    state.envelope = input;
    return Buffer.from(`ENV${JSON.stringify(input)}`);
  },
}));
vi.mock("@/lib/document-storage", () => ({
  storeDocument: async (type: string, legId: string, edition: number, buffer: Buffer) => ({
    pdfPath: `${type}/${legId}/ed${edition}.pdf`,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  }),
}));

import { generateEdp, generateEnv, generateLir, generateLoadsheet } from "../src/app/[locale]/(app)/documents/actions";
import { getLoadPlanAhmData } from "../src/lib/load-plan-ahm";

let stationId: string;
let aircraftId: string;
let oldDocumentId: string;

beforeAll(async () => {
  const station = await db.station.upsert({
    where: { iata: "ASB" },
    create: { iata: "ASB", icao: "UTAA", name: "Ashgabat", timezone: "Asia/Ashgabat" },
    update: {},
  });
  stationId = station.id;
  const user = await db.user.create({
    data: { email: `revision-${randomBytes(6).toString("hex")}@test.local`, name: "Revision Test", role: "ADMIN", passwordHash: "x" },
  });
  state.user = { id: user.id, role: "ADMIN" };
  const aircraft = await db.aircraft.upsert({
    where: { registration: "EZ-F430" },
    create: { registration: "EZ-F430", type: "Airbus A330-243 P2F", ahmDataRef: "a330-243p2f/ed1-rev2" },
    update: {},
  });
  aircraftId = aircraft.id;
  for (const revision of [0, 2]) {
    const doc = await db.ahmDocument.upsert({
      where: { aircraftType_edition_revision: { aircraftType: "a330-243p2f", edition: 1, revision } },
      create: { aircraftType: "a330-243p2f", edition: 1, revision, effectiveDate: new Date("2025-06-10"), dataPath: `a330-243p2f/ed1-rev${revision}`, approvedBy: "Test" },
      update: {},
    });
    if (revision === 0) oldDocumentId = doc.id;
  }
});

afterAll(async () => { await db.$disconnect(); });

async function savedPlan(pin = true, calculation = true): Promise<string> {
  const flight = await db.flight.create({
    data: { flightNo: `REV${randomBytes(6).toString("hex")}`, date: new Date("2026-12-04"), serviceType: "CARGO", aircraftId },
  });
  const leg = await db.flightLeg.create({
    data: { flightId: flight.id, seq: 1, fromStationId: stationId, toStationId: stationId, stdDep: new Date("2026-12-04T10:00:00Z"), staArr: new Date("2026-12-04T16:00:00Z") },
  });
  await db.loadPlan.create({
    data: {
      legId: leg.id, version: 1, status: "FINALIZED", createdById: state.user!.id,
      ahmDocumentId: pin ? oldDocumentId : null, cockpitCrew: 2, courierCrew: 1,
      loadItems: { create: t5692Input.loadItems.map((item) => {
        const position = t5692Input.positions.find((p) => p.code === item.position)!;
        return { ...item, deck: position.deck, uldType: position.uldType };
      }) },
    },
  });
  await db.fuelRecord.create({ data: { legId: leg.id, ...t5692Input.fuel, refuelMode: "MANUAL" } });
  if (calculation) {
    await db.wnbCalculation.create({
      data: { legId: leg.id, edition: 1, inputHash: flight.id, ahmDocumentId: oldDocumentId, resultJson: calculateWnb(t5692Input) as unknown as Prisma.InputJsonValue },
    });
  }
  return leg.id;
}

it("keeps new calculations on the latest revision and recorded data on its exact revision", async () => {
  expect((await getLoadPlanAhmData("a330-243p2f/ed1-rev0", "EZ-F430")).dowDoiBreakdown.revision).toBe(2);
  expect((await getLoadPlanAhmData("a330-243p2f/ed1-rev2", "EZ-F430", oldDocumentId)).dowDoiBreakdown.revision).toBe(0);
});

it("prints the recorded calculation's AHM revision on the loadsheet", async () => {
  expect(await generateLoadsheet({ legId: await savedPlan() })).toMatchObject({ ok: true });
  expect(state.loadsheet?.ahmRevision).toBe(0);
});

it("uses the recorded revision's CG curves for the envelope", async () => {
  expect(await generateEnv({ legId: await savedPlan() })).toMatchObject({ ok: true });
  const old = loadAhmData("a330-243p2f", 1, 0);
  expect(state.envelope?.zfwLimits).toEqual(old.cgLimits.zfw);
  expect(state.envelope?.takeoffLimits).toEqual(old.cgLimits.takeoff);
});

it.each([{ name: "LIR", generate: generateLir }, { name: "EDP", generate: generateEdp }])("recovers a legacy plan's revision from its calculation for $name", async ({ generate }) => {
  expect(await generate({ legId: await savedPlan(false) })).toMatchObject({ ok: true });
});

it.each([{ name: "LIR", generate: generateLir }, { name: "EDP", generate: generateEdp }])("refuses an unrecorded revision instead of assuming today's AHM for $name", async ({ generate }) => {
  expect(await generate({ legId: await savedPlan(false, false) })).toMatchObject({ ok: false, error: "notFound" });
});
