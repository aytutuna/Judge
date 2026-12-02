import { describe, expect, it } from "vitest";
import type { Entitlement, SubscriptionView } from "../lib/account-types";
import { billingView } from "../lib/billing-view";

const sub = (over: Partial<SubscriptionView> = {}): SubscriptionView => ({
  source: "web",
  productId: "monthly",
  periodStart: "2026-11-01T00:00:00.000Z",
  periodEnd: "2026-12-01T00:00:00.000Z",
  willRenew: true,
  used: 12,
  cap: 35,
  ...over,
});
const ent = (subscription: SubscriptionView | null, credits = 3): Entitlement => ({
  canUsePremium: true,
  blockedReason: null,
  credits,
  subscription,
  resetsAt: null,
});

describe("billingView", () => {
  it("has no plan without a subscription, and keeps the credits", () => {
    expect(billingView(ent(null, 5), false)).toEqual({ plan: null, credits: 5 });
  });

  it("names who bills the plan", () => {
    const source = (s: SubscriptionView["source"]) => billingView(ent(sub({ source: s })), false).plan?.source;
    expect([source("web"), source("app_store"), source("play_store"), source("admin"), source("promo")]).toEqual(["stripe", "apple", "google", "other", "other"]);
  });

  it("an active plan carries its period, usage and cap", () => {
    expect(billingView(ent(sub()), false)).toEqual({
      plan: { source: "stripe", status: "active", periodEnd: "2026-12-01T00:00:00.000Z", used: 12, cap: 35 },
      credits: 3,
    });
  });

  it("a plan that will not renew is cancelling, even when the card also failed", () => {
    expect(billingView(ent(sub({ willRenew: false })), true).plan?.status).toBe("cancelling");
  });

  it("a refused card is payment_failed on a web plan only", () => {
    expect(billingView(ent(sub()), true).plan?.status).toBe("payment_failed");
    expect(billingView(ent(sub({ source: "app_store" })), true).plan?.status).toBe("active");
  });
});
