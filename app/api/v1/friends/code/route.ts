import { codeDeleteHandler, codeGetHandler, codePostHandler } from "@/lib/friends/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/code: make a friend code. */
export async function POST(req: Request) {
  return codePostHandler(req);
}

/** GET /api/v1/friends/code: the live code's expiry and uses left. */
export async function GET(req: Request) {
  return codeGetHandler(req);
}

/** DELETE /api/v1/friends/code: revoke it. */
export async function DELETE(req: Request) {
  return codeDeleteHandler(req);
}
