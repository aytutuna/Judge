import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  emailConfigured: vi.fn(),
  sendCaseReadyEmail: vi.fn(),
  sendWriteYoursEmail: vi.fn(),
  findUserById: vi.fn(),
  entitlementWriteBatch: vi.fn(),
  emailOn: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getAuth: async () => ({ $context: Promise.resolve({ internalAdapter: { findUserById: m.findUserById } }) }),
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  emailConfigured: m.emailConfigured,
  sendCaseReadyEmail: m.sendCaseReadyEmail,
  sendWriteYoursEmail: m.sendWriteYoursEmail,
}));
vi.mock("@/lib/entitlements", () => ({ entitlementWriteBatch: m.entitlementWriteBatch }));
vi.mock("@/lib/push/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/push/db")>()), emailOn: m.emailOn }));

import { caseReadyEmailContent, writeYoursEmailContent } from "../lib/email";
import { notifyOwnerCaseReady, notifyOwnerSideWaiting } from "../lib/cases/notify";
import type { CaseRow } from "../lib/cases/db";

const ROW = { id: "case00000001", ownerId: "owner-1", lang: "tr" } as CaseRow;

beforeEach(() => {
  vi.resetAllMocks();
  m.findUserById.mockResolvedValue({ id: "owner-1", email: "owner@example.org" });
  m.entitlementWriteBatch.mockResolvedValue([{ rowsAffected: 1 }]);
  m.sendCaseReadyEmail.mockResolvedValue(undefined);
  m.sendWriteYoursEmail.mockResolvedValue(undefined);
  m.emailOn.mockResolvedValue(true);
});

describe("notifyOwnerCaseReady", () => {
  it("does nothing when email is not configured", async () => {
    m.emailConfigured.mockReturnValue(false);
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.findUserById).not.toHaveBeenCalled();
    expect(m.sendCaseReadyEmail).not.toHaveBeenCalled();
  });

  it("claims the notice, then emails the owner a link to the case page in the case language", async () => {
    m.emailConfigured.mockReturnValue(true);
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.entitlementWriteBatch.mock.calls[0][0][0].sql).toMatch(/owner_notified = 1 WHERE id = \? AND owner_notified = 0/);
    expect(m.sendCaseReadyEmail).toHaveBeenCalledWith({
      to: "owner@example.org",
      url: "https://settle.example/c/case00000001",
      lang: "tr",
    });
  });

  it("sends nothing when the notice was already claimed, and never throws or logs the address", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.entitlementWriteBatch.mockResolvedValue([{ rowsAffected: 0 }]);
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.sendCaseReadyEmail).not.toHaveBeenCalled();
    m.entitlementWriteBatch.mockResolvedValue([{ rowsAffected: 1 }]);
    m.sendCaseReadyEmail.mockRejectedValue(new Error("case email rejected: HTTP 500"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyOwnerCaseReady(ROW, "https://settle.example")).resolves.toBeUndefined();
    expect(JSON.stringify(err.mock.calls)).not.toContain("owner@example.org");
    err.mockRestore();
  });
});

describe("the owner's email switches", () => {
  it("a verdict email switched off is not claimed or sent", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.emailOn.mockResolvedValue(false);
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.emailOn).toHaveBeenCalledWith("owner-1", "verdict");
    expect(m.entitlementWriteBatch).not.toHaveBeenCalled();
    expect(m.sendCaseReadyEmail).not.toHaveBeenCalled();
  });

  it("a write-yours email switched off is not sent, and the push is not its business", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.emailOn.mockResolvedValue(false);
    await notifyOwnerSideWaiting(ROW, "https://settle.example");
    expect(m.emailOn).toHaveBeenCalledWith("owner-1", "answered");
    expect(m.sendWriteYoursEmail).not.toHaveBeenCalled();
  });

  it("both emails still go when the switch cannot be read", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.emailOn.mockRejectedValue(new Error("no such column: email_verdict"));
    await notifyOwnerSideWaiting(ROW, "https://settle.example");
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.sendWriteYoursEmail).toHaveBeenCalledTimes(1);
    expect(m.sendCaseReadyEmail).toHaveBeenCalledTimes(1);
  });

  it("each email reads its own event only", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.emailOn.mockImplementation(async (_user: string, event: string) => event !== "answered");
    await notifyOwnerSideWaiting(ROW, "https://settle.example");
    await notifyOwnerCaseReady(ROW, "https://settle.example");
    expect(m.sendWriteYoursEmail).not.toHaveBeenCalled();
    expect(m.sendCaseReadyEmail).toHaveBeenCalledTimes(1);
  });
});

describe("notifyOwnerSideWaiting", () => {
  it("does nothing when email is not configured", async () => {
    m.emailConfigured.mockReturnValue(false);
    await notifyOwnerSideWaiting(ROW, "https://settle.example");
    expect(m.findUserById).not.toHaveBeenCalled();
    expect(m.sendWriteYoursEmail).not.toHaveBeenCalled();
  });

  it("asks the owner to write theirs, without touching the verdict notice flag", async () => {
    m.emailConfigured.mockReturnValue(true);
    await notifyOwnerSideWaiting(ROW, "https://settle.example");
    expect(m.entitlementWriteBatch).not.toHaveBeenCalled();
    expect(m.sendCaseReadyEmail).not.toHaveBeenCalled();
    expect(m.sendWriteYoursEmail).toHaveBeenCalledWith({
      to: "owner@example.org",
      url: "https://settle.example/c/case00000001",
      lang: "tr",
    });
  });

  it("never throws or logs the address", async () => {
    m.emailConfigured.mockReturnValue(true);
    m.sendWriteYoursEmail.mockRejectedValue(new Error("case email rejected: HTTP 500"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyOwnerSideWaiting(ROW, "https://settle.example")).resolves.toBeUndefined();
    expect(JSON.stringify(err.mock.calls)).not.toContain("owner@example.org");
    err.mockRestore();
  });
});

describe("writeYoursEmailContent", () => {
  it("links the case page and reads from the case screen's strings", () => {
    const en = writeYoursEmailContent("https://settle.example/c/abc", "en");
    expect(en.text).toContain("https://settle.example/c/abc");
    expect(en.text).toContain("They've written their side.");
    expect(en.html).toContain('href="https://settle.example/c/abc"');
    expect(en.subject).toBe("They've written their side");
  });
});

describe("caseReadyEmailContent", () => {
  it("names nobody, links the case and speaks Turkish with sen", () => {
    const en = caseReadyEmailContent("https://settle.example/c/abc", "en");
    expect(en.subject).toContain("Judge");
    expect(en.html).toContain(">Judge</p>");
    expect(JSON.stringify([en, caseReadyEmailContent("https://x.example/c/abc", "tr")])).not.toContain("Settle");
    expect(en.text).toContain("https://settle.example/c/abc");
    expect(en.html).toContain('href="https://settle.example/c/abc"');
    const tr = caseReadyEmailContent("https://settle.example/c/abc", "tr");
    expect(tr.text).toContain("sen başlattığın");
    expect(tr.text).toContain("Judge'da");
    expect(tr.html).not.toMatch(/\bsiz\b|iniz\b/);
  });
});
