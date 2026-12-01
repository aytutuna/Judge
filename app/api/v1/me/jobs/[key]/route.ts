import { jobOpenHandler } from "@/lib/push/job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/me/jobs/{privateId}: the verdict a one-sided push opens, for the account that owns it. */
export async function GET(req: Request, ctx: RouteContext<"/api/v1/me/jobs/[key]">) {
  const { key } = await ctx.params;
  return jobOpenHandler(req, key);
}
