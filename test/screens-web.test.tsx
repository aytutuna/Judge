// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FriendLink } from "../components/social/FriendLink";
import { NotificationsView } from "../components/social/NotificationsView";
import { UpgradeScreen, UsageScreen } from "../components/account/PlanViews";
import { t } from "../lib/i18n";

const viewer = vi.hoisted(() => ({
  refresh: vi.fn(() => Promise.resolve()),
  router: { replace: vi.fn(), push: vi.fn() },
  state: {
    status: "ready",
    me: { user: { id: "u1", email: "a@example.org", name: "A", image: null }, entitlement: null, age: null },
    config: { features: { push: true } },
  } as Record<string, unknown>,
}));

vi.mock("../lib/use-viewer", () => ({
  useViewer: () => viewer.state,
  refreshViewer: viewer.refresh,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => viewer.router,
  usePathname: () => "/",
}));
vi.mock("../components/shell/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const signedIn = viewer.state.me;
const signedOut = { user: null, entitlement: null, age: null };

const on = { push: true, email: true };
const allOn = { answered: on, verdict: on, failed: on, friend_request: on, accepted: on, friend_case: on };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Pending = { body: { events: Record<string, Record<string, boolean>> }; resolve: (r: Response) => void };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  viewer.state.me = signedIn;
});

describe("notifications page", () => {
  let patches: Pending[];
  beforeEach(() => {
    patches = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return new Promise<Response>((resolve) => patches.push({ body: JSON.parse(String(init.body)), resolve }));
        }
        return Promise.resolve(json({ events: allOn }));
      }),
    );
  });

  const label = (row: string, col: "push" | "email") => `${t("en", row as never)}: ${t("en", `notify.column.${col}` as never)}`;

  it("has no email switch on the failed row", async () => {
    render(<NotificationsView />);
    await screen.findByLabelText(label("notify.verdict", "email"));
    expect(screen.queryByLabelText(label("notify.failed", "email"))).toBeNull();
    expect(screen.getByLabelText(label("notify.failed", "push"))).toBeTruthy();
  });

  it("hides the failed row when push is off, since it has no other switch", async () => {
    viewer.state.config = { features: { push: false } };
    try {
      render(<NotificationsView />);
      await screen.findByLabelText(label("notify.verdict", "email"));
      expect(screen.queryByText(t("en", "notify.failed"))).toBeNull();
    } finally {
      viewer.state.config = { features: { push: true } };
    }
  });

  it("sends one save at a time and the later taps go out together", async () => {
    render(<NotificationsView />);
    const a = await screen.findByLabelText(label("notify.verdict", "push"));
    const b = screen.getByLabelText(label("notify.answered", "push"));
    const c = screen.getByLabelText(label("notify.answered", "email"));
    fireEvent.click(a);
    fireEvent.click(b);
    fireEvent.click(c);
    expect(patches).toHaveLength(1);
    expect(patches[0].body.events).toEqual({ verdict: { push: false } });
    await act(async () => {
      patches[0].resolve(json({ events: { ...allOn, verdict: { push: false, email: true } } }));
    });
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1].body.events).toEqual({ answered: { push: false, email: false } });
    // While the second save runs, the screen keeps the newer taps.
    expect((b as HTMLInputElement).checked).toBe(false);
    await act(async () => {
      patches[1].resolve(json({ events: { ...allOn, verdict: { push: false, email: true }, answered: { push: false, email: false } } }));
    });
    expect((a as HTMLInputElement).checked).toBe(false);
    expect((c as HTMLInputElement).checked).toBe(false);
  });

  it("goes back to the last saved state when a save fails", async () => {
    render(<NotificationsView />);
    const a = (await screen.findByLabelText(label("notify.verdict", "push"))) as HTMLInputElement;
    const b = screen.getByLabelText(label("notify.answered", "push")) as HTMLInputElement;
    fireEvent.click(a);
    fireEvent.click(b);
    await act(async () => {
      patches[0].resolve(json({ code: "x" }, 500));
    });
    await waitFor(() => expect(a.checked).toBe(true));
    expect(b.checked).toBe(true);
    expect(patches).toHaveLength(1);
    expect(screen.getByText(t("en", "notify.failedSave"))).toBeTruthy();
  });
});

describe("friend link page", () => {
  it("signed out, names the person from the public preview", async () => {
    viewer.state.me = signedOut;
    const fetchMock = vi.fn(() => Promise.resolve(json({ username: "sam_1", displayName: "Sam" })));
    vi.stubGlobal("fetch", fetchMock);
    render(<FriendLink code="ABCD-EFGH" />);
    await screen.findByText("Sign in to add Sam (@sam_1).");
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0][0]).toBe("/api/v1/friend-link/preview");
    expect(calls).toHaveLength(1);
  });

  it("uses @username when there is no display name, and the invalid text for a dead code", async () => {
    viewer.state.me = signedOut;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json({ username: "sam_1", displayName: null }))));
    render(<FriendLink code="ABCD-EFGH" />);
    await screen.findByText("Sign in to add @sam_1.");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json({ code: "not_found" }, 404))));
    render(<FriendLink code="DEAD-CODE" />);
    await screen.findByText(t("en", "friends.code.invalid"));
  });

  it("still offers Sign in when the preview fails for another reason", async () => {
    viewer.state.me = signedOut;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json({ code: "rate_limited" }, 429))));
    render(<FriendLink code="ABCD-EFGH" />);
    await screen.findByText(t("en", "friends.loadFailed"));
    expect(screen.getByText(t("en", "nav.signIn"))).toBeTruthy();
  });
});

describe("usage page", () => {
  const plan = (status: string, used: number) => ({
    plan: { source: "stripe", status, periodEnd: "2026-12-20T00:00:00.000Z", used, cap: 35 },
    credits: 0,
  });

  it("offers the packs to a subscriber", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(plan("active", 35)))));
    render(<UsageScreen />);
    await screen.findByText(t("en", "upgrade.packs.title"));
    expect(screen.getAllByText(t("en", "upgrade.pack.buy")).length).toBeGreaterThan(0);
  });

  it("refreshes the viewer before sending a planless account to Upgrade", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json({ plan: null, credits: 2 }))));
    render(<UsageScreen />);
    await waitFor(() => expect(viewer.router.replace).toHaveBeenCalledWith("/upgrade"));
    expect(viewer.refresh).toHaveBeenCalled();
    expect(viewer.refresh.mock.invocationCallOrder[0]).toBeLessThan(viewer.router.replace.mock.invocationCallOrder[0]);
  });

  it("does not promise more verdicts on a plan that is ending", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(plan("cancelling", 35)))));
    render(<UsageScreen />);
    await screen.findByText(t("en", "upgrade.packs.title"));
    expect(screen.queryByText(/More on/)).toBeNull();
  });
});

describe("upgrade page after a pack purchase", () => {
  it("shows the credits once the second read has them", async () => {
    window.history.replaceState(null, "", "/upgrade?checkout=done");
    const me = (credits: number) => ({ ...(signedIn as object), entitlement: { credits, subscription: null } });
    viewer.state.me = me(0);
    let n = 0;
    viewer.refresh.mockImplementation(() => {
      if (++n === 2) viewer.state.me = me(10);
      return Promise.resolve();
    });
    render(<UpgradeScreen />);
    const credits = await screen.findByTestId("upgrade-credits");
    expect(credits.textContent).toBe(`${t("en", "account.credits")}: 0`);
    await waitFor(() => expect(screen.getByTestId("upgrade-credits").textContent).toBe(`${t("en", "account.credits")}: 10`), {
      timeout: 4000,
    });
    viewer.refresh.mockImplementation(() => Promise.resolve());
    window.history.replaceState(null, "", "/");
  });
});
