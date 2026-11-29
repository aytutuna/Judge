import { blockListHandler, blockPostHandler } from "@/lib/blocks/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/blocks: the people the account blocked, by the names it saw. */
export async function GET(req: Request) {
  return blockListHandler(req);
}

/** POST /api/v1/blocks: block the person on a case side or behind a verdict. */
export async function POST(req: Request) {
  return blockPostHandler(req);
}
