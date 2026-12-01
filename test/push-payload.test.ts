import { describe, expect, it } from "vitest";
import { ENABLED } from "../lib/langs";
import { pushEnabled } from "../lib/features";
import { inviteHash, inviteToken } from "../lib/cases/invite";
import { apnsBody, buildPush, caseVerdictRef, fcmMessage, jobVerdictRef, parseVerdictRef, type PushKind } from "../lib/push/payload";
import { PUSH_TEXT_KEYS, PUSH_TEXTS, pushText, pushTextsComplete, type PushTexts } from "../lib/push/texts";

const KINDS: PushKind[] = ["answered", "verdict", "failed", "friend_request", "accepted", "friend_case"];

/** Stand-in words for every key in every shipped language. */
function fullTexts(): PushTexts {
  return Object.fromEntries(PUSH_TEXT_KEYS.map((k) => [k, Object.fromEntries(ENABLED.map((l) => [l, `${k} ${l}`]))]));
}

const CASE_ID = "Ab3dEf6hJk9m";
const VERDICT_ID = "Qw8rTy2uIo5p";
const JOB_ID = "0123456789abcdef0123456789abcdef";
const REFS: Record<PushKind, string[]> = {
  answered: [CASE_ID],
  verdict: [caseVerdictRef(CASE_ID, "round-1"), jobVerdictRef(JOB_ID)],
  failed: [caseVerdictRef(CASE_ID, "round-1"), jobVerdictRef(JOB_ID)],
  accepted: ["Fs1234567890"],
  friend_request: ["Rq1234567890"],
  friend_case: ["Dl1234567890"],
};

describe("the texts", () => {
  it("every key has a text in every shipped language", () => {
    expect(Object.keys(PUSH_TEXTS).sort()).toEqual([...PUSH_TEXT_KEYS].sort());
    for (const key of PUSH_TEXT_KEYS) for (const lang of ENABLED) expect(pushText(key, lang)).toBeDefined();
    expect(pushTextsComplete()).toBe(true);
  });

  it("a missing text drops the push instead of sending a blank or an English stand-in", () => {
    const texts = fullTexts();
    delete texts["push.verdict.body"]!.tr;
    expect(buildPush("verdict", REFS.verdict[0], "tr", texts)).toBeNull();
    expect(buildPush("verdict", REFS.verdict[0], "en", texts)).not.toBeNull();
    texts["push.answered.title"]!.de = "  ";
    expect(buildPush("answered", CASE_ID, "de", texts)).toBeNull();
    expect(buildPush("answered", CASE_ID, "xx", fullTexts())).toBeNull();
  });
});

describe("features.push", () => {
  it("is off unless PUSH_ENABLED is 1, whatever the texts", () => {
    expect(pushEnabled({})).toBe(false);
    expect(pushEnabled({ PUSH_ENABLED: "0" })).toBe(false);
    expect(pushEnabled({ PUSH_ENABLED: "1" })).toBe(true);
  });

  it("needs the switch and every shipped language", () => {
    const texts = fullTexts();
    expect(pushEnabled({ PUSH_ENABLED: "1" }, texts)).toBe(true);
    expect(pushEnabled({}, texts)).toBe(false);
    expect(pushEnabled({ PUSH_ENABLED: "0" }, texts)).toBe(false);
    delete texts["push.friendCase.body"]!.ja;
    expect(pushTextsComplete(texts)).toBe(false);
    expect(pushEnabled({ PUSH_ENABLED: "1" }, texts)).toBe(false);
  });
});

describe("the payload", () => {
  const texts = fullTexts();
  const messages = KINDS.flatMap((kind) => REFS[kind].map((ref) => ({ kind, ref, msg: buildPush(kind, ref, "en", texts)! })));

  it("builds for every kind and ref", () => {
    expect(messages).toHaveLength(8);
    for (const { msg } of messages) expect(msg).toBeTruthy();
  });

  it("carries the case id or nothing, never a verdict id, an invite token or a /v/ path", () => {
    const token = inviteToken(CASE_ID, "nonce-1")!;
    const secrets = [VERDICT_ID, token, inviteHash(token), "verdict-0123456789"];
    for (const { msg } of messages) {
      const text = JSON.stringify([msg, apnsBody(msg), fcmMessage(msg, "tok".padEnd(40, "x"))]);
      for (const s of secrets) expect(text).not.toContain(s);
      expect(text).not.toMatch(/\/v\/|\/r\/|invite|token=/i);
    }
  });

  it("opens only a path from the short fixed list, within about 80 bytes", () => {
    const allowed = [/^\/c\/[A-Za-z0-9_-]{12}$/, /^\/j\/[0-9a-f]{32}$/, /^\/friends$/, /^\/friends\/requests$/, /^\/friends\/cases\/[A-Za-z0-9_-]+$/];
    for (const { msg } of messages) {
      expect(allowed.some((re) => re.test(msg.path)), msg.path).toBe(true);
      expect(Buffer.byteLength(JSON.stringify({ k: msg.kind, p: msg.path }))).toBeLessThanOrEqual(80);
    }
  });

  it("opens a case by its id and a one-sided verdict by its private id", () => {
    expect(buildPush("answered", CASE_ID, "en", texts)?.path).toBe(`/c/${CASE_ID}`);
    expect(buildPush("verdict", caseVerdictRef(CASE_ID, "r2"), "en", texts)?.path).toBe(`/c/${CASE_ID}`);
    expect(buildPush("verdict", jobVerdictRef(JOB_ID), "en", texts)?.path).toBe(`/j/${JOB_ID}`);
  });

  it("a failed push opens what the verdict push would, and an accepted one the friends list", () => {
    expect(buildPush("failed", jobVerdictRef(JOB_ID), "en", texts)?.path).toBe(`/j/${JOB_ID}`);
    expect(buildPush("failed", caseVerdictRef(CASE_ID, "r2"), "en", texts)?.path).toBe(`/c/${CASE_ID}`);
    expect(buildPush("failed", "garbage", "en", texts)).toBeNull();
    const accepted = buildPush("accepted", "Fs1234567890", "en", texts)!;
    expect(accepted.path).toBe("/friends");
    expect(accepted.collapseId).toBe("fa:Fs1234567890");
  });

  it("collapses by case, so a later round replaces an unread earlier one", () => {
    const one = buildPush("verdict", caseVerdictRef(CASE_ID, "r1"), "en", texts)!;
    const two = buildPush("verdict", caseVerdictRef(CASE_ID, "r2"), "en", texts)!;
    expect(one.collapseId).toBe(two.collapseId);
    expect(buildPush("answered", CASE_ID, "en", texts)!.collapseId).toBe(`a:${CASE_ID}`);
    expect(buildPush("friend_request", "Rq1234567890", "en", texts)!.collapseId).toBe("fr:Rq1234567890");
    expect(buildPush("friend_case", "Dl1234567890", "en", texts)!.collapseId).toBe("fc:Dl1234567890");
    for (const { msg } of messages) expect(Buffer.byteLength(msg.collapseId)).toBeLessThanOrEqual(64);
  });

  it("a one-sided verdict collapses under its private id", () => {
    const msg = buildPush("verdict", jobVerdictRef(JOB_ID), "en", texts)!;
    expect(msg.collapseId).toBe(`v:${JOB_ID}`);
    expect(msg.threadId).toBe(`j:${JOB_ID}`);
    expect(buildPush("verdict", jobVerdictRef("f".repeat(32)), "en", texts)!.collapseId).not.toBe(msg.collapseId);
  });

  it("expires answered, verdict and failed in a day and the friend kinds in three", () => {
    const ttl = (kind: PushKind) => messages.find((x) => x.kind === kind)!.msg.ttlSec;
    expect(ttl("answered")).toBe(86400);
    expect(ttl("verdict")).toBe(86400);
    expect(ttl("failed")).toBe(86400);
    expect(ttl("accepted")).toBe(259200);
    expect(ttl("friend_request")).toBe(259200);
    expect(ttl("friend_case")).toBe(259200);
  });

  it("a badge count goes into the APNs body and the FCM notification, and only when there is one", () => {
    const msg = { ...buildPush("verdict", caseVerdictRef(CASE_ID, "r1"), "en", texts)!, badge: 3 };
    expect(apnsBody(msg).aps).toMatchObject({ badge: 3 });
    expect(fcmMessage(msg, "T".repeat(40)).message.android.notification).toMatchObject({ notification_count: 3 });
    const zero = { ...msg, badge: 0 };
    expect(apnsBody(zero).aps).toMatchObject({ badge: 0 });
    expect(fcmMessage(zero, "T".repeat(40)).message.android.notification).toMatchObject({ notification_count: 0 });
  });

  it("the APNs body has no badge or mutable-content and the FCM message is a notification message", () => {
    const msg = buildPush("verdict", caseVerdictRef(CASE_ID, "r1"), "en", texts)!;
    expect(apnsBody(msg)).toEqual({
      aps: { alert: { title: msg.title, body: msg.body }, sound: "default", "thread-id": `c:${CASE_ID}` },
      k: "verdict",
      p: `/c/${CASE_ID}`,
    });
    const fcm = fcmMessage(msg, "T".repeat(40)).message;
    expect(fcm.notification).toEqual({ title: msg.title, body: msg.body });
    expect(fcm.data).toEqual({ k: "verdict", p: `/c/${CASE_ID}` });
    expect(fcm.android).toMatchObject({ priority: "HIGH", ttl: "86400s", collapse_key: msg.collapseId, notification: { tag: msg.collapseId } });
  });

  it("refuses a ref it cannot read", () => {
    expect(buildPush("verdict", "garbage", "en", texts)).toBeNull();
    expect(buildPush("verdict", "x:abc", "en", texts)).toBeNull();
    expect(parseVerdictRef("c:")).toBeNull();
    expect(parseVerdictRef(caseVerdictRef(CASE_ID, "r"))).toEqual({ type: "c", id: CASE_ID });
  });
});
