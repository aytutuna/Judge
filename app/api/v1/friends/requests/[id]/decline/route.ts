import { requestDeclineHandler } from "@/lib/friends/requests-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/requests/{id}/decline */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/friends/requests/[id]/decline">) {
  const { id } = await ctx.params;
  return requestDeclineHandler(req, id);
}
