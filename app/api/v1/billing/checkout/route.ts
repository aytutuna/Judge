import { NextResponse } from "next/server";
import { countryOf } from "@/lib/analytics/validate";
import { apiErrorBody, type ApiErrorCode } from "@/lib/api-errors";
import { isSameOrigin } from "@/lib/auth";
import { deadBearerResponse, lookupViewer } from "@/lib/bearer-guard";
import { getEntitlement } from "@/lib/entitlements";
import { checkUserLimits } from "@/lib/ratelimit";
import { stripeEnabled } from "@/lib/stripe";
import { createCheckoutUrl, isWebProduct } from "@/lib/stripe-billing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const fail = (code: ApiErrorCode, status: number, message: string, headers: Record<string, string> = {}) =>
  NextResponse.json(apiErrorBody(code, message), { status, headers: { ...NO_STORE, ...headers } });

/** POST /api/v1/billing/checkout { product: "pack_1" | "pack_10" | "monthly" }:
 * a Stripe Checkout page for the signed-in account, answered as `{ url }`
 * (Stripe's portal instead when the account's plan is past due, so the card can be fixed).
 * 503 not_configured while web payments are off, 409 in_progress when the
 * account already holds a monthly plan (any store or the web, or one Stripe still lists). */
export async function POST(req: Request): Promise<NextResponse> {
  if (!stripeEnabled()) return fail("not_configured", 503, "Web payments are not set up on this server.");
  const { viewer, deadBearer, refused } = await lookupViewer(req);
  if (deadBearer) return deadBearerResponse();
  if (refused) return refused;
  if (!viewer) return fail("signin_required", 401, "Sign in first.");
  if (viewer.via === "cookie" && !isSameOrigin(req)) return fail("bad_origin", 403, "Cross-site request refused.");

  let product: unknown;
  try {
    product = ((await req.json()) as { product?: unknown }).product;
  } catch {
    product = null;
  }
  if (!isWebProduct(product)) return fail("invalid", 400, 'Send { "product": "pack_1" | "pack_10" | "monthly" }.');

  const limit = await checkUserLimits(viewer.user.id, "checkout");
  if (!limit.ok) {
    if (limit.code === "unavailable") return fail("unavailable", 503, "Try again in a minute.");
    return NextResponse.json(apiErrorBody("rate_limited", "Too many attempts — try again later.", { retryAfterSec: limit.retryAfterSec }), {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": String(limit.retryAfterSec) },
    });
  }

  let webPlanInLedger = false;
  try {
    if (product === "monthly") {
      const sub = (await getEntitlement(viewer.user.id)).subscription;
      if (sub && sub.source !== "web") return fail("in_progress", 409, "You already have a monthly plan.");
      webPlanInLedger = sub !== null;
    }
    const result = await createCheckoutUrl({
      userId: viewer.user.id,
      email: viewer.user.email,
      product,
      country: countryOf(req.headers),
      webPlanInLedger,
    });
    if (!result) return fail("unavailable", 503, "This product is not available right now.");
    if ("refused" in result) return fail("in_progress", 409, "You already have a monthly plan.");
    return NextResponse.json({ url: result.url }, { headers: NO_STORE });
  } catch (e) {
    console.error("[stripe] checkout failed:", e instanceof Error ? e.message : String(e));
    return fail("unavailable", 503, "Could not start the checkout. Try again.");
  }
}
