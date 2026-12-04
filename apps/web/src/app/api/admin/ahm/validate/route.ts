import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { validateUploadFiles } from "../_shared";
import { readUploadFormData } from "../_upload-body";

/**
 * Faz 5 upload flow, step 1 — validates every uploaded JSON file against
 * @tua/ahm-data's zod schemas and returns a preview (per-file ok/error +
 * a short summary). Never writes anything to disk or the database.
 *
 * This route sits under /api, which middleware.ts's matcher intentionally
 * excludes (API routes handle their own auth) — so the ADMIN check has to
 * happen here explicitly, not rely on the page-level middleware guard.
 */
export async function POST(request: Request): Promise<Response> {
  const session = await auth();
  if (!session?.user || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = await readUploadFormData(request);
  if (!body.ok) return NextResponse.json({ error: body.error, results: [], allOk: false }, { status: body.status });
  const { results, allOk } = await validateUploadFiles(body.formData);

  return NextResponse.json({ results, allOk });
}
