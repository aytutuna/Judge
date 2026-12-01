import { NextResponse } from "next/server";
import { apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { checkUserLimits } from "@/lib/ratelimit";
import { stripeEnabled } from "@/lib/stripe";
import { createPortalUrl } from "@/lib/stripe-billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const fail = (code: ApiErrorCode, status: number, message: string, headers: Record<string, string> = {}) =>
  NextResponse.json(apiErrorBody(code, message), { status, headers: { ...NO_STORE, ...headers } });

/** POST /api/v1/billing/portal: Stripe's customer portal for the signed-in
 * account's web plan, answered as `{ url }`. 404 when the account never
 * bought on the web. */
export async function POST(req: Request): Promise<NextResponse> {
  if (!stripeEnabled()) return fail("not_configured", 503, "Web payments are not set up on this server.");
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return deadBearerResponse();
  if (refused) return refused;
  if (!viewer) return fail("signin_required", 401, "Sign in first.");
  if (viewer.via === "cookie" && !isSameOrigin(req)) return fail("bad_origin", 403, "Cross-site request refused.");

  const limit = await checkUserLimits(viewer.user.id, "checkout");
  if (!limit.ok) {
    if (limit.code === "unavailable") return fail("unavailable", 503, "Try again in a minute.");
    return NextResponse.json(apiErrorBody("rate_limited", "Too many attempts — try again later.", { retryAfterSec: limit.retryAfterSec }), {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSec) },
    });
  }

  try {
    const url = await createPortalUrl(viewer.user.id);
    if (!url) return fail("not_found", 404, "No web plan on this account.");
    return NextResponse.json({ url }, { headers: NO_STORE });
  } catch (e) {
    console.error("[stripe] portal failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable", 503, "Could not open the plan page. Try again.");
  }
}
