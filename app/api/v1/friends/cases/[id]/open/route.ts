import { caseOpenHandler } from "@/lib/friends/deliveries-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/cases/{id}/open: the invite link of a case a friend sent. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/friends/cases/[id]/open">) {
  const { id } = await ctx.params;
  return caseOpenHandler(req, id);
}
