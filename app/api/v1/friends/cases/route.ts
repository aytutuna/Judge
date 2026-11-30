import { casesGetHandler } from "@/lib/friends/deliveries-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/friends/cases: cases friends sent to you. */
export async function GET(req: Request) {
  return casesGetHandler(req);
}
