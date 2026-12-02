import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BlockButton } from "../components/social/BlockButton";
import { ReportButton } from "../components/social/ReportDialog";
import type { MeResponse } from "../lib/account-types";
import { t } from "../lib/i18n";
import { accountLinks } from "../lib/menu-links";
import { friendError, requestLimitKey, sendErrorKey, waitText, whoText } from "../lib/social-client";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
const me = (subscribed: boolean): MeResponse =>
  ({
    user: { id: "u1", email: "a@example.org", name: "A", image: null },
    entitlement: {
      canUsePremium: subscribed,
      blockedReason: null,
      credits: 0,
      resetsAt: null,
      subscription: subscribed
        ? { source: "web", productId: "monthly", periodStart: "", periodEnd: "", willRenew: true, used: 0, cap: 35 }
        : null,
    },
    age: null,
  }) as unknown as MeResponse;

describe("account menu links", () => {
  it("signed out: Pricing only", () => {
    expect(accountLinks(null).map((l) => l.href)).toEqual(["/pricing"]);
    expect(accountLinks({ user: null, entitlement: null, age: null }).map((l) => l.href)).toEqual(["/pricing"]);
  });
  it("signed in without a plan: Friends and Upgrade, no Pricing", () => {
    expect(accountLinks(me(false)).map((l) => l.href)).toEqual(["/friends", "/upgrade"]);
  });
  it("a subscriber: Friends, Billing and Usage", () => {
    expect(accountLinks(me(true)).map((l) => l.href)).toEqual(["/friends", "/billing", "/usage"]);
  });
});

describe("report and block", () => {
  it("a verdict report offers every reason but the name one", () => {
    const html = renderToStaticMarkup(<ReportButton lang="en" target={{ type: "verdict", id: "abc" }} />);
    expect(html).toContain(esc(t("en", "report.reason.intimate_image")));
    expect(html).toContain(esc(t("en", "report.title")));
    expect(html).not.toContain(esc(t("en", "report.reason.username")));
  });
  it("a person report names them and adds the name reason", () => {
    const html = renderToStaticMarkup(<ReportButton lang="en" target={{ type: "person", friend: "f1" }} name="sam_1" />);
    expect(html).toContain(esc(t("en", "report.titlePerson", { name: "sam_1" })));
    expect(html).toContain(esc(t("en", "report.reason.username")));
  });
  it("block from a side says the invite link closes; from a person it does not", () => {
    const side = renderToStaticMarkup(<BlockButton lang="en" target={{ case: "c", party: "b" }} label="Party B" />);
    expect(side).toContain(esc(t("en", "block.confirmTitleSide", { label: "Party B" })));
    expect(side).toContain(esc(t("en", "block.confirmBodySide")));
    const person = renderToStaticMarkup(<BlockButton lang="en" target={{ username: "sam_1" }} label="sam_1" />);
    expect(person).toContain(esc(t("en", "block.confirmTitle", { name: "sam_1" })));
    expect(person).not.toContain(esc(t("en", "block.confirmBodySide")));
  });
});

describe("friends helpers", () => {
  const fail = (code: string | null) => ({ ok: false as const, status: 400, code, retryAfterSec: null });
  it("shows @username with no display name", () => {
    expect(whoText("en", { username: "sam_1", displayName: null })).toBe("@sam_1");
    expect(whoText("en", { username: "sam_1", displayName: "Sam" })).toBe("Sam (@sam_1)");
  });
  it("picks the text by the server's code", () => {
    expect(friendError("en", fail("friend_limit"), "friends.requestFailed", "friends.limit.requests")).toBe(t("en", "friends.limit.friends"));
    expect(friendError("en", fail("rate_limited"), "friends.requestFailed", "friends.limit.search")).toBe(t("en", "friends.limit.search"));
    expect(friendError("en", fail("age_unconfirmed"), "friends.requestFailed", "friends.limit.search")).toBe(t("en", "friends.needDob"));
    expect(friendError("en", fail("age_parent_pending"), "friends.requestFailed", "friends.limit.search")).toBe(t("en", "friends.gateHeld"));
    expect(friendError("en", fail(null), "friends.requestFailed", "friends.limit.search")).toBe(t("en", "friends.requestFailed"));
  });
  it("maps the server's send codes", () => {
    expect(sendErrorKey("friend_limit")).toBe("friends.send.noRoom");
    expect(sendErrorKey("invalid")).toBe("friends.send.failed");
    expect(sendErrorKey("case_closed")).toBe("friends.send.closed");
    expect(sendErrorKey("rate_limited")).toBe("friends.send.limit");
  });
  it("tells the 300 friends cap from the 20 pending one", () => {
    expect(requestLimitKey(300)).toBe("friends.limit.friends");
    expect(requestLimitKey(12)).toBe("friends.limit.pending");
  });
  it("turns a wait into a phrase", () => {
    expect(waitText("en", null, 3 * 3600)).toBe(t("en", "wait.hours", { n: 3 }));
  });
});
