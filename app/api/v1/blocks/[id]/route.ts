import { blockDeleteHandler } from "@/lib/blocks/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/v1/blocks/{id}: lift a block. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/blocks/[id]">) {
  const { id } = await ctx.params;
  return blockDeleteHandler(req, id);
}
