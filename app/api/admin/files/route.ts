import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { deleteFiles, FileError, listFiles, uploadFile } from "@/lib/server/content-files";
import { MAX_FILE_BYTES } from "@/lib/files";
export const runtime = "nodejs";
function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json(listFiles(request.nextUrl.searchParams));
}
function authorize(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
}
async function handlePOST(request: NextRequest) {
  const denied = authorize(request); if (denied) return denied;
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) return error("Choose a file to upload.");
  if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES + 64 * 1024) return error("Files must be 20 MB or smaller.", 413);
  let file: FormDataEntryValue | null;
  try { file = (await request.formData()).get("file"); } catch { return error("Invalid file upload."); }
  if (!(file instanceof File)) return error("Choose a file to upload.");
  try { return json({ file: await uploadFile(file) }, 201); }
  catch (cause) { if (cause instanceof FileError) return error(cause.message, cause.status); throw cause; }
}
async function handleDELETE(request: NextRequest) {
  const denied = authorize(request); if (denied) return denied;
  const body = await bodyObject(request); if (!body) return error("Invalid JSON body.");
  try { deleteFiles(body.files); return json({ ok: true }); }
  catch (cause) { if (cause instanceof FileError) return error(cause.message, cause.status); throw cause; }
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
export const DELETE = adminRoute(handleDELETE);
