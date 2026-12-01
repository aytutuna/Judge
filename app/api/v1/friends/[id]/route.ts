import { friendDeleteHandler } from "@/lib/friends/requests-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/v1/friends/{id}: unfriend. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/friends/[id]">) {
  const { id } = await ctx.params;
  return friendDeleteHandler(req, id);
}
