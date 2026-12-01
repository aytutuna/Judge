// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ webCheckout: true }));
const entitlement = {
  canUsePremium: true,
  blockedReason: null,
  credits: 0,
  resetsAt: null,
  subscription: { source: "web", productId: "monthly", periodStart: "2026-11-01T00:00:00Z", periodEnd: "2026-12-01T00:00:00Z", willRenew: true, used: 0, cap: 35 },
};

vi.mock("../lib/use-viewer", async (orig) => ({
  ...(await orig<typeof import("../lib/use-viewer")>()),
  useViewer: () => ({
    status: "ready",
    me: { user: { id: "u1", name: "Ada", email: "ada@example.com" }, entitlement, age: null },
    config: { signIn: {}, premiumEnabled: true, pricing: { currency: "USD", purchasesEnabled: false, webCheckout: viewer.webCheckout, packs: [{ id: "pack_1", credits: 1, priceUsd: 1 }, { id: "pack_10", credits: 10, priceUsd: 7.5 }], monthly: { id: "monthly", priceUsd: 15, fairUseCap: 35, periodDays: 30 } } },
  }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/pricing" }));

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("../lib/api-fetch", async (orig) => ({ ...(await orig<typeof import("../lib/api-fetch")>()), apiFetch }));

import { PricingView } from "../components/account/PricingView";

beforeEach(() => {
  viewer.webCheckout = true;
  apiFetch.mockReset();
});
afterEach(cleanup);

describe("PricingView checkout", () => {
  it("buy buttons come back after the page is restored from the back-forward cache", async () => {
    apiFetch.mockImplementation(() => new Promise(() => {}));
    render(<PricingView />);
    const buy = screen.getAllByRole("button", { name: "$1.00" })[0];
    fireEvent.click(buy);
    await waitFor(() => expect((buy as HTMLButtonElement).disabled).toBe(true));
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });
    await waitFor(() => expect((buy as HTMLButtonElement).disabled).toBe(false));
  });

  it("shows the rate limit wording for a 429 and the generic line for anything else", async () => {
    apiFetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: "rate_limited", retryAfterSec: 600 }), { status: 429 }));
    render(<PricingView />);
    fireEvent.click(screen.getAllByRole("button", { name: "$1.00" })[0]);
    expect((await screen.findByRole("alert")).textContent).toContain("10 minutes");
    apiFetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: "in_progress" }), { status: 409 }));
    fireEvent.click(screen.getAllByRole("button", { name: "$1.00" })[0]);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Try again in a minute."));
  });

  it("Manage subscription shows only while web checkout is on", () => {
    render(<PricingView />);
    expect(screen.queryByText("Manage subscription")).not.toBeNull();
    cleanup();
    viewer.webCheckout = false;
    render(<PricingView />);
    expect(screen.queryByText("Manage subscription")).toBeNull();
  });
});
