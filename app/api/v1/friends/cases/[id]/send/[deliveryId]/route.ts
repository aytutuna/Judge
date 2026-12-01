import { sendDeleteHandler } from "@/lib/friends/deliveries-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/v1/friends/cases/{id}/send/{deliveryId}: take a sent case back. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/v1/friends/cases/[id]/send/[deliveryId]">) {
  const { id, deliveryId } = await ctx.params;
  return sendDeleteHandler(req, id, deliveryId);
}
