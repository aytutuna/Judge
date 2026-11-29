import { searchGetHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/friends/search?q=: exact username search. */
export async function GET(req: Request) {
  return searchGetHandler(req);
}
