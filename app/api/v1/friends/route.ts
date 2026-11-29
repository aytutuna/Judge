import { friendsGetHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/friends: the account's Friends home. */
export async function GET(req: Request) {
  return friendsGetHandler(req);
}
