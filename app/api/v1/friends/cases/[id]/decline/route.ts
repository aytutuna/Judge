import { caseDeclineHandler } from "@/lib/friends/deliveries-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/v1/friends/cases/{id}/decline: hide a case a friend sent. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/friends/cases/[id]/decline">) {
  const { id } = await ctx.params;
  return caseDeclineHandler(req, id);
}
