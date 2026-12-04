import { describe, expect, it } from "vitest";
import { isoWeekdayInZone } from "../src/lib/format-date";

describe("station weekday", () => {
  it("uses the next local day east of UTC", () => {
    const instant = new Date("2026-12-06T21:00:00Z");
    expect(isoWeekdayInZone(instant, "UTC")).toBe(7);
    expect(isoWeekdayInZone(instant, "Asia/Ashgabat")).toBe(1);
  });

  it("uses the previous local day west of UTC", () => {
    const instant = new Date("2026-12-07T01:00:00Z");
    expect(isoWeekdayInZone(instant, "UTC")).toBe(1);
    expect(isoWeekdayInZone(instant, "America/New_York")).toBe(7);
  });

  it("returns the same key across standard time and daylight saving time", () => {
    expect(isoWeekdayInZone(new Date("2026-01-04T23:30:00Z"), "Europe/Berlin")).toBe(1);
    expect(isoWeekdayInZone(new Date("2026-07-05T22:30:00Z"), "Europe/Berlin")).toBe(1);
  });
});
