import { z } from "zod";

// Well above the checked-in AHM tables (119 entries, 2,596 nodes, depth 6),
// while bounding the work and error allocation of Zod 3's collection parsers.
export const JSON_INPUT_LIMITS = {
  collectionEntries: 1000,
  nodes: 10000,
  depth: 16,
  stringLength: 4096,
  keyLength: 256,
} as const;
export const MAX_VALIDATION_DETAILS = 20;

type InputPath = (string | number)[];
interface InputLimitError { path: InputPath; message: string }

/** Run before Zod: .max() alone still parses every array item in Zod 3. */
export function findJsonInputLimit(input: unknown): InputLimitError | undefined {
  const pending: { value: unknown; path: InputPath }[] = [{ value: input, path: [] }];
  let scheduled = 1;
  while (pending.length) {
    const { value, path } = pending.pop()!;
    if (path.length > JSON_INPUT_LIMITS.depth) return { path, message: "JSON nesting is too deep." };
    if (typeof value === "string" && value.length > JSON_INPUT_LIMITS.stringLength) {
      return { path, message: "JSON string is too long." };
    }
    if (value === null || typeof value !== "object") continue;

    const keys = Array.isArray(value) ? undefined : Object.keys(value);
    const count = keys ? keys.length : (value as unknown[]).length;
    // Check length before reading any child, including malformed rows.
    if (count > JSON_INPUT_LIMITS.collectionEntries) {
      return { path, message: `JSON collection exceeds ${JSON_INPUT_LIMITS.collectionEntries} entries.` };
    }
    scheduled += count;
    if (scheduled > JSON_INPUT_LIMITS.nodes) return { path, message: "JSON contains too many values." };
    for (let i = 0; i < count; i++) {
      const key = keys ? keys[i]! : i;
      if (typeof key === "string" && key.length > JSON_INPUT_LIMITS.keyLength) {
        return { path, message: "JSON field name is too long." };
      }
      pending.push({ value: (value as Record<string | number, unknown>)[key], path: [...path, key] });
    }
  }
}

/** Fatal preprocessing prevents the inner schema from producing amplified errors. */
export function withJsonInputLimits<T extends z.ZodTypeAny>(schema: T, limitMessage?: string) {
  return z.preprocess((value, ctx) => {
    const error = findJsonInputLimit(value);
    if (error) {
      ctx.addIssue({ code: "custom", ...error, message: limitMessage ?? error.message, fatal: true });
      return z.NEVER;
    }
    return value;
  }, schema);
}

/** Never serialize ZodError.message: it expands the entire issue tree. */
export function validationDetails(error: z.ZodError, limit = MAX_VALIDATION_DETAILS) {
  return error.issues.slice(0, Math.max(0, Math.min(limit, MAX_VALIDATION_DETAILS))).map((issue) => ({
    field: issue.path.join(".").slice(0, 256),
    message: issue.message.slice(0, 300),
  }));
}
