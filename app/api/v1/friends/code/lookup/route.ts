import { codeLookupHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/code/lookup: who a code belongs to. */
export async function POST(req: Request) {
  return codeLookupHandler(req);
}
