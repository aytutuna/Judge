import { requestPostHandler, requestsGetHandler } from "@/lib/friends/requests-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/requests: ask someone by username or friend code. */
export async function POST(req: Request) {
  return requestPostHandler(req);
}

/** GET /api/v1/friends/requests: requests received and sent. */
export async function GET(req: Request) {
  return requestsGetHandler(req);
}
