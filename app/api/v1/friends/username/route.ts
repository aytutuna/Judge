import { usernameGetHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/friends/username?name=: is it free. */
export async function GET(req: Request) {
  return usernameGetHandler(req);
}
