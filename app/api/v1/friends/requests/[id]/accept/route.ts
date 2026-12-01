import { requestAcceptHandler } from "@/lib/friends/requests-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/requests/{id}/accept */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/friends/requests/[id]/accept">) {
  const { id } = await ctx.params;
  return requestAcceptHandler(req, id);
}
