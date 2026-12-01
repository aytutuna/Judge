import type { Entitlement, GrantSource } from "./account-types";

/**
 * GET /api/v1/me/billing: what the Billing and Usage pages show.
 * `plan` is null without an active monthly plan. `source` says who bills it
 * (stripe: the website; apple; google; other: granted by us). A client on
 * another platform shows billing.otherPlatform instead of a button that
 * cannot work; for "other" it shows the status and dates only, with no
 * button and no note, since nobody bought that plan. `status`: "cancelling" is a plan that will not renew (it
 * ends at `periodEnd`), "payment_failed" a web plan whose card was
 * refused (access still ends at `periodEnd`, no grace).
 */
export type BillingView = {
  plan: {
    source: "stripe" | "apple" | "google" | "other";
    status: "active" | "cancelling" | "payment_failed";
    /** Renewal date, or the end date when the plan is not renewing. ISO. */
    periodEnd: string;
    /** Verdicts the plan covered this period, and its cap. */
    used: number;
    cap: number;
  } | null;
  /** Credits from packs: not tied to the period. */
  credits: number;
};

const SOURCE: Record<GrantSource, "stripe" | "apple" | "google" | "other"> = {
  web: "stripe",
  app_store: "apple",
  play_store: "google",
  admin: "other",
  promo: "other",
};

export function billingView(entitlement: Entitlement, webPastDue: boolean): BillingView {
  const sub = entitlement.subscription;
  if (!sub) return { plan: null, credits: entitlement.credits };
  const source = SOURCE[sub.source];
  const status = !sub.willRenew ? "cancelling" : source === "stripe" && webPastDue ? "payment_failed" : "active";
  return { plan: { source, status, periodEnd: sub.periodEnd, used: sub.used, cap: sub.cap }, credits: entitlement.credits };
}
