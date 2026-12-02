import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("../lib/use-viewer", async (orig) => ({
  ...(await orig<typeof import("../lib/use-viewer")>()),
  useViewer: () => ({ config: null, me: viewer.me, status: "ready" }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/pricing" }));

import { PricingTable, PricingView, type PricingTableProps } from "../components/account/PricingView";
import type { PricingInfo } from "../lib/account-types";
import { t } from "../lib/i18n";
import { PRICING, formatPrice } from "../lib/pricing";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
const count = (s: string, needle: string) => s.split(needle).length - 1;

/** As GET /api/v1/config returns it. */
const pricing: PricingInfo = JSON.parse(JSON.stringify(PRICING));

function render(over: Partial<PricingTableProps> = {}): string {
  return renderToStaticMarkup(
    <PricingTable lang="en" pricing={pricing} premiumEnabled signedIn={false} signInOffered {...over} />,
  );
}

describe("PricingTable", () => {
  it("leads with the free first verdict and has no Free plan", () => {
    const html = renderToStaticMarkup(<PricingView />);
    expect(html).toContain("Your first verdict is");
    expect(t("en", "pricing.title")).toBe("Your first verdict is on us.");
    expect(t("tr", "pricing.title")).toBe("İlk kararın bizden.");
    expect(render()).not.toContain('id="plan-free"');
  });

  it("signed in: asks for more verdicts instead of promising the first one", () => {
    viewer.me = { user: { id: "u1", name: "Ada", email: "ada@example.com" }, entitlement: null };
    try {
      const html = renderToStaticMarkup(<PricingView />).replaceAll(" ", " ");
      expect(html).toContain("Get more verdicts.");
      expect(html).not.toContain("on us");
      expect(html).not.toContain("your first verdict is free");
    } finally {
      viewer.me = null;
    }
    expect(t("tr", "pricing.titleMember")).toBe("Daha fazla karar al.");
  });

  it("lists what every verdict gets, every pack and the monthly plan", () => {
    const html = render();
    expect(html).toContain('id="plan-included"');
    expect(html).toContain(`aria-label="${t("en", "pricing.buy.title")}"`);
    for (const p of pricing.packs) {
      expect(html).toContain(p.credits === 1 ? "1 verdict" : `${p.credits} verdicts`);
      expect(html).toContain(formatPrice(p.priceUsd, "en"));
      if (p.credits > 1) expect(html).toContain(`${formatPrice(p.priceUsd / p.credits, "en")} per verdict`);
    }
    expect(html).toContain(`${pricing.monthly.fairUseCap} verdicts a month`);
    expect(html).toContain("Renews every month");
    expect(html).toContain(formatPrice(pricing.monthly.priceUsd, "en"));
  });

  it("the monthly card names the offer and shows its price once", () => {
    const html = render();
    const monthly = html.slice(html.indexOf(`${pricing.monthly.fairUseCap} verdicts a month`));
    const card = monthly.slice(0, monthly.indexOf("</li>"));
    expect(count(card, formatPrice(pricing.monthly.priceUsd, "en"))).toBe(1);
  });

  it("prices come first, then the heading, then what every verdict gets", () => {
    const html = renderToStaticMarkup(<PricingView />);
    const at = (s: string) => html.indexOf(s);
    expect(at("<h1")).toBeGreaterThan(at(formatPrice(pricing.monthly.priceUsd, "en")));
    expect(at("<h1")).toBeGreaterThan(at("1 verdict"));
    expect(at("<h1")).toBeLessThan(at(t("en", "pricing.packsLead")));
    expect(at(t("en", "pricing.packsLead"))).toBeLessThan(at('id="plan-included"'));
    expect(at("verdicts a month")).toBeGreaterThan(at("10 verdicts"));
  });

  it("the one-verdict card does not repeat its price as a per-verdict line", () => {
    const html = render();
    expect(html).not.toContain(`${formatPrice(1, "en")} per verdict`);
    expect(html).toContain(`${formatPrice(0.75, "en")} per verdict`);
  });

  it("once purchases open the button carries the price and the card does not repeat it", () => {
    const html = render({ pricing: { ...pricing, purchasesEnabled: true } });
    expect(html).not.toContain("offerPrice");
    expect(html).not.toContain("Coming soon");
    expect(count(html, ">" + formatPrice(pricing.monthly.priceUsd, "en") + "<")).toBe(1);
  });

  it("buy buttons are disabled and say Coming soon while purchases are off", () => {
    const html = render();
    const offers = pricing.packs.length + 1;
    expect(count(html, ">Coming soon<")).toBe(offers);
    expect(count(html, "disabled=\"\">Coming soon<")).toBe(offers);
  });

  it("formats prices the Turkish way in Turkish", () => {
    const html = render({ lang: "tr" });
    expect(html).toContain(formatPrice(7.5, "tr"));
    expect(html).toContain("Yakında");
    expect(html).toContain(`Ayda ${pricing.monthly.fairUseCap} karar`);
  });

  it("signed out with premium on: a sign-in call to action back to pricing", () => {
    expect(render()).toContain('href="/signin?next=%2Fpricing"');
    expect(render()).toContain(t("en", "pricing.signIn"));
    expect(render({ signedIn: true })).not.toContain("/signin");
  });

  it("no sign-in method set up: no sign-in call to action (it would be a dead end)", () => {
    const html = render({ signInOffered: false });
    expect(html).not.toContain("/signin");
    expect(html).toContain(">Coming soon<");
  });

  it("premium off: still a preview, but no sign-in call to action", () => {
    const html = render({ premiumEnabled: false });
    expect(html).toContain(esc(t("en", "pricing.preview")));
    expect(html).not.toContain("/signin");
    expect(html).toContain(">Coming soon<");
  });

  it("while config is loading: neither the preview notice nor the sign-in link", () => {
    const html = render({ premiumEnabled: null });
    expect(html).not.toContain(esc(t("en", "pricing.preview")));
    expect(html).not.toContain("/signin");
  });
});

describe("PricingTable: web checkout", () => {
  const web: PricingInfo = { ...pricing, webCheckout: true };
  const onBuy = () => {};

  it("signed in: the buy buttons carry the price and work", () => {
    const html = render({ pricing: web, signedIn: true, onBuy });
    expect(html).not.toContain("disabled");
    expect(html).toContain(formatPrice(PRICING.monthly.priceUsd, "en"));
    expect(html).not.toContain(t("en", "pricing.comingSoon"));
  });

  it("signed out: the buttons lead to sign in", () => {
    const html = render({ pricing: web, onBuy });
    expect(count(html, 'href="/signin?next=%2Fpricing"')).toBeGreaterThanOrEqual(3);
  });

  it("off: still Coming soon, whatever the handler", () => {
    const html = render({ pricing, signedIn: true, onBuy });
    expect(count(html, t("en", "pricing.comingSoon"))).toBe(3);
  });

  it("a web plan gets Manage subscription and no second monthly purchase", () => {
    const entitlement = {
      canUsePremium: true, blockedReason: null, credits: 0, resetsAt: null,
      subscription: { source: "web" as const, productId: "monthly", periodStart: "2026-11-01T00:00:00Z", periodEnd: "2026-12-01T00:00:00Z", willRenew: true, used: 0, cap: 35 },
    };
    const html = render({ pricing: web, signedIn: true, onBuy, onManage: () => {}, entitlement });
    expect(html).toContain(t("en", "settings.manageSubscription"));
    expect(count(html, "disabled")).toBe(1);
    const store = render({ pricing: web, signedIn: true, onBuy, onManage: () => {}, entitlement: { ...entitlement, subscription: { ...entitlement.subscription, source: "app_store" as const } } });
    expect(store).not.toContain(t("en", "settings.manageSubscription"));
    // Any active plan, store ones too, blocks a second monthly purchase.
    expect(count(store, "disabled")).toBe(1);
  });
});
