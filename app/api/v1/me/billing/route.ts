import { NextResponse } from "next/server";
import { apiErrorBody } from "@/lib/api-errors";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { billingView } from "@/lib/billing-view";
import { getEntitlement } from "@/lib/entitlements";
import { checkUserLimits } from "@/lib/ratelimit";
import { stripeEnabled } from "@/lib/stripe";
import { webPlanPastDue } from "@/lib/stripe-billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** GET /api/v1/me/billing: the plan's source, status and renewal date, the verdicts used this period out of the cap, and the extra credits (see BillingView). Cookie or bearer. */
export async function GET(req: Request): Promise<NextResponse> {
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return deadBearerResponse();
  if (refused) return refused;
  if (!viewer) return NextResponse.json(apiErrorBody("signin_required", "Sign in first."), { status: 401, headers: NO_STORE });
  const limit = await checkUserLimits(viewer.user.id, "history_list").catch(() => null);
  if (!limit?.ok) {
    return NextResponse.json(
      apiErrorBody(limit && limit.code !== "unavailable" ? "rate_limited" : "unavailable", "Try again in a minute."),
      { status: limit && limit.code !== "unavailable" ? 429 : 503, headers: NO_STORE },
    );
  }
  try {
    const entitlement = await getEntitlement(viewer.user.id);
    const web = entitlement.subscription?.source === "web" && entitlement.subscription.willRenew && stripeEnabled();
    return NextResponse.json(billingView(entitlement, web ? await webPlanPastDue(viewer.user.id) : false), { headers: NO_STORE });
  } catch (e) {
    console.error("[billing] view failed:", e instanceof Error ? e.message : String(e));
    return NextResponse.json(apiErrorBody("unavailable", "Your plan is unavailable right now."), { status: 503, headers: NO_STORE });
  }
}
