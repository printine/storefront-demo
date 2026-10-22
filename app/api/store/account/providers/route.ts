import { googleSignInEnabled } from "@/lib/server/google-auth";
import { json } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() {
  return json({ google: googleSignInEnabled() });
}
