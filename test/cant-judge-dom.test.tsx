// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppealSection, type AppealDraft } from "../components/case/AppealForm";
import type { EvidenceController } from "../components/case/EvidencePicker";
import { VerdictView } from "../components/VerdictView";
import { HELPLINE_URL } from "../components/verdict/CantJudgeCard";
import { t } from "../lib/i18n";
import type { CantJudgeReason } from "../lib/types";
import { OWNER, TWO_SIDED_RESULT } from "./ui-case-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const noop = () => {};
const evidence: EvidenceController = {
  items: [],
  tokens: [],
  busy: false,
  full: false,
  failure: null,
  overLimit: false,
  add: noop,
  remove: noop,
  clear: noop,
};
const draft: AppealDraft = { text: "", setText: noop, evidence, sending: false, error: null, canSubmit: false, submit: async () => {} };

function cantJudge(reason: CantJudgeReason) {
  return { ...TWO_SIDED_RESULT, headline: "", cant_judge: reason };
}

describe("can't-judge cards", () => {
  it.each([
    ["not_argument", "notArgument"],
    ["refused", "refused"],
  ] as const)("%s shows its headline and body, no action", (reason, key) => {
    render(<VerdictView result={cantJudge(reason)} lang="en" />);
    expect(screen.getByText(t("en", `cantJudge.${key}.headline`))).toBeTruthy();
    expect(screen.getByText(t("en", `cantJudge.${key}.body`))).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(t("en", "card.appeal"))).toBeNull();
  });

  it("support shows the helpline link", () => {
    render(<VerdictView result={cantJudge("support")} lang="en" />);
    expect(screen.getByText(t("en", "cantJudge.support.headline"))).toBeTruthy();
    expect(screen.getByText(t("en", "cantJudge.support.body"))).toBeTruthy();
    expect(screen.getByRole("link", { name: t("en", "cantJudge.support.action") }).getAttribute("href")).toBe(HELPLINE_URL);
  });

  it("a refused appeal shows the refused card, a support one the support card", () => {
    const failed = (reason?: "support") => ({
      ...OWNER.appealed,
      appeals: [{ ...OWNER.appealed.appeals[0], status: "failed" as const, error: "refused" as const, ...(reason ? { reason } : {}) }],
      appeal: { allowed: true, blockedBy: null },
    });
    const { unmount } = render(<AppealSection lang="en" view={failed()} signInHref="/signin" draft={draft} />);
    expect(screen.getByText(t("en", "cantJudge.refused.headline"))).toBeTruthy();
    expect(screen.queryByRole("link", { name: t("en", "cantJudge.support.action") })).toBeNull();
    unmount();
    render(<AppealSection lang="en" view={failed("support")} signInHref="/signin" draft={draft} />);
    expect(screen.getByText(t("en", "cantJudge.support.headline"))).toBeTruthy();
    expect(screen.getByRole("link", { name: t("en", "cantJudge.support.action") })).toBeTruthy();
  });
});
