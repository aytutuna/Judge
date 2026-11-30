import { sendPostHandler, sentGetHandler } from "@/lib/friends/deliveries-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/cases/{id}/send: send a waiting case to a friend. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/friends/cases/[id]/send">) {
  const { id } = await ctx.params;
  return sendPostHandler(req, id);
}

/** GET /api/v1/friends/cases/{id}/send: who the case was sent to. */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/friends/cases/[id]/send">) {
  const { id } = await ctx.params;
  return sentGetHandler(req, id);
}
