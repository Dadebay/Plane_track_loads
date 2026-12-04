# JSON input resource limits

AHM uploads and load-plan/schedule writes check input size before Zod
validates individual records. This bounds parsing work and error allocation
in the current Zod 3 dependency; adding `.max()` to an array alone would
still validate all its children.

- AHM multipart body: 12 MiB, counted from the stream even if Content-Length
  is absent or inaccurate. Oversized requests return HTTP 413 before parsing
  multipart files; malformed multipart returns HTTP 400.
- Each required AHM JSON file: 1 MiB, checked before reading its text.
- JSON structure: at most 1,000 entries per collection, 10,000 total values,
  nesting depth 16, 4,096 characters per string and 256 per field name.
- Validation responses: at most 20 Zod details per request, including across
  all AHM files, with bounded field paths and messages. The complete ZodError
  is never serialized into a response.

These limits exceed the checked-in AHM Rev.0 and Rev.2 data. Both revisions
and normal load-plan parsing are covered by regression tests. Authentication
and role checks still precede validation, and confirmation revalidates the
uploaded data before writing files or database rows.

This is an application-level mitigation. Dependency audit entries remain
until their affected dependency versions are separately upgraded.
