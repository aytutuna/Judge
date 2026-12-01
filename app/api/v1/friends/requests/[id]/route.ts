import { requestDeleteHandler } from "@/lib/friends/requests-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/v1/friends/requests/{id}: withdraw a request. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/friends/requests/[id]">) {
  const { id } = await ctx.params;
  return requestDeleteHandler(req, id);
}
