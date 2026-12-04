import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { saveLoadPlanSchema } from "../src/lib/load-plan-contract";
import { findJsonInputLimit, JSON_INPUT_LIMITS, validationDetails, withJsonInputLimits } from "../src/lib/input-limits";

describe("untrusted load-plan collections", () => {
  it("rejects an oversized item list before validating individual rows", () => {
    const items = Array.from({ length: 3000 }, () => ({}));
    Object.defineProperty(items, 0, { get: () => { throw new Error("row must not be read"); } });
    const result = saveLoadPlanSchema.safeParse({ items });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(result.error.issues[0]?.path).toEqual(["items"]);
    }
  });

  it("also rejects oversized fuel allocations before their rows are read", () => {
    const allocations = new Array(3000);
    Object.defineProperty(allocations, 0, { get: () => { throw new Error("row must not be read"); } });
    const result = saveLoadPlanSchema.safeParse({ fuel: { allocations } });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(["fuel", "allocations"]);
  });
});

describe("JSON preflight boundaries", () => {
  it("accepts the collection, key and string limits and rejects the next entry/character", () => {
    expect(findJsonInputLimit(new Array(JSON_INPUT_LIMITS.collectionEntries).fill(null))).toBeUndefined();
    expect(findJsonInputLimit(new Array(JSON_INPUT_LIMITS.collectionEntries + 1))).toBeDefined();
    const object = Object.fromEntries(Array.from({ length: JSON_INPUT_LIMITS.collectionEntries }, (_, i) => [`k${i}`, null]));
    expect(findJsonInputLimit(object)).toBeUndefined();
    expect(findJsonInputLimit({ ...object, extra: null })).toBeDefined();
    expect(findJsonInputLimit({ ["x".repeat(JSON_INPUT_LIMITS.keyLength)]: "x".repeat(JSON_INPUT_LIMITS.stringLength) })).toBeUndefined();
    expect(findJsonInputLimit({ ["x".repeat(JSON_INPUT_LIMITS.keyLength + 1)]: null })).toBeDefined();
    expect(findJsonInputLimit("x".repeat(JSON_INPUT_LIMITS.stringLength + 1))).toBeDefined();
  });

  it("bounds depth and cyclic input without recursive stack overflow", () => {
    const nested = (depth: number) => Array.from({ length: depth }).reduce<unknown>((v) => [v], null);
    expect(findJsonInputLimit(nested(JSON_INPUT_LIMITS.depth))).toBeUndefined();
    expect(findJsonInputLimit(nested(JSON_INPUT_LIMITS.depth + 1))).toBeDefined();
    const cycle: unknown[] = [];
    cycle.push(cycle);
    expect(findJsonInputLimit(cycle)).toBeDefined();
  });

  it("bounds the total number of values even when each collection fits", () => {
    const values = Array.from({ length: 1000 }, (_, i) => new Array(i === 999 ? 8 : 9).fill(null));
    expect(findJsonInputLimit(values)).toBeUndefined(); // exactly 10,000 nodes
    values[999]!.push(null);
    expect(findJsonInputLimit(values)?.message).toContain("too many values");
  });

  it("does not run the inner schema for rejected input", () => {
    const check = vi.fn(() => true);
    const guarded = withJsonInputLimits(z.unknown().refine(check));
    expect(guarded.safeParse(new Array(1001)).success).toBe(false);
    expect(check).not.toHaveBeenCalled();
    expect(guarded.safeParse({ valid: true }).success).toBe(true);
    expect(check).toHaveBeenCalledOnce();
  });

  it("clips the detail count and text without reading ZodError.message", () => {
    const error = new z.ZodError(Array.from({ length: 50 }, () => ({ code: "custom" as const, path: ["p".repeat(500)], message: "m".repeat(1000) })));
    Object.defineProperty(error, "message", { get: () => { throw new Error("must not serialize"); } });
    const details = validationDetails(error);
    expect(details).toHaveLength(20);
    expect(details.every((d) => d.field.length <= 256 && d.message.length <= 300)).toBe(true);
    expect(validationDetails(error, 2)).toHaveLength(2);
  });
});
