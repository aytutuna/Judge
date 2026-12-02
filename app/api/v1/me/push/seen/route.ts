import { seenPostHandler } from "@/lib/push/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/me/push/seen: the app was opened; resets the badge count. */
export async function POST(req: Request) {
  return seenPostHandler(req);
}
