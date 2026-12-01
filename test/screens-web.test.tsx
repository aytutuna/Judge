// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FriendLink } from "../components/social/FriendLink";
import { NotificationsView } from "../components/social/NotificationsView";
import { UsageScreen } from "../components/account/PlanViews";
import { t } from "../lib/i18n";

const viewer = vi.hoisted(() => ({
  state: {
    status: "ready",
    me: { user: { id: "u1", email: "a@example.org", name: "A", image: null }, entitlement: null, age: null },
    config: { features: { push: true } },
  } as Record<string, unknown>,
}));

vi.mock("../lib/use-viewer", () => ({
  useViewer: () => viewer.state,
  refreshViewer: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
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

  it("does not promise more verdicts on a plan that is ending", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(plan("cancelling", 35)))));
    render(<UsageScreen />);
    await screen.findByText(t("en", "upgrade.packs.title"));
    expect(screen.queryByText(/More on/)).toBeNull();
  });
});
