"use client";

import { useId, useRef, useState } from "react";
import { askSignIn } from "@/lib/feedback-client";
import { t, type Key, type Lang } from "@/lib/i18n";
import { call } from "@/lib/social-client";
import { useViewer } from "@/lib/use-viewer";
import { HELPLINE_URL } from "../verdict/CantJudgeCard";
import account from "../account/AccountPages.module.css";
import styles from "./social.module.css";

export type ReportTarget =
  | { type: "verdict"; id: string }
  | { type: "side"; case: string; party: "a" | "b" | "c" | "d" }
  | { type: "person"; friend?: string; request?: string; username?: string };

const REASONS = ["harassment", "hate", "sexual", "intimate_image", "self_harm", "violence", "spam", "username", "other"] as const;
type Reason = (typeof REASONS)[number];

const NOTE_MAX = 1000;

/** A "Report" button and the sheet it opens. Signed out, the button asks for sign-in. */
export function ReportButton({
  lang,
  target,
  name,
  className,
}: {
  lang: Lang;
  target: ReportTarget;
  /** Names the person on a person report. */
  name?: string;
  className?: string;
}) {
  const viewer = useViewer();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<Key | null>(null);
  const person = target.type === "person";
  const title = person && name ? t(lang, "report.titlePerson", { name }) : t(lang, "report.title");

  function open() {
    if (!viewer.me?.user) return askSignIn();
    ref.current?.showModal();
  }

  async function send() {
    if (!reason) return;
    setState("sending");
    setError(null);
    const r = await call("POST", "/api/v1/reports", { target, reason, ...(note.trim() ? { note: note.trim() } : {}) });
    if (r.ok) return setState("sent");
    setState("idle");
    setError(r.code === "not_found" || r.code === "removed" ? "report.unavailable" : r.code === "rate_limited" ? "report.limit" : "report.failed");
  }

  return (
    <>
      <button type="button" className={className ?? account.textBtn} onClick={open}>
        {t(lang, "report.action")}
      </button>
      <dialog
        ref={ref}
        className={account.dialog}
        aria-labelledby={`${id}-title`}
        onClose={() => {
          setReason(null);
          setNote("");
          setState("idle");
          setError(null);
        }}
      >
        <h2 id={`${id}-title`} className={account.dialogTitle}>
          {title}
        </h2>
        {state === "sent" ? (
          <>
            <p className={account.dialogText} role="status">
              {t(lang, "report.sent")} {t(lang, "report.sentHelp")}
            </p>
            {reason === "self_harm" ? (
              <p className={account.dialogText}>
                {t(lang, "report.selfHarmHelp")}{" "}
                <a className={styles.helpLink} href={HELPLINE_URL} target="_blank" rel="noopener noreferrer">
                  {t(lang, "cantJudge.support.action")}
                </a>
              </p>
            ) : null}
            {reason === "intimate_image" ? <p className={account.dialogText}>{t(lang, "report.intimateHelp")}</p> : null}
            <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
              {t(lang, "judging.close")}
            </button>
          </>
        ) : (
          <>
            <fieldset className={styles.reasons}>
              <legend className={account.dialogText}>{t(lang, "report.lead")}</legend>
              {REASONS.filter((r) => r !== "username" || person).map((r) => (
                <label key={r} className={styles.reason}>
                  <input type="radio" name={`${id}-reason`} checked={reason === r} onChange={() => setReason(r)} />
                  {t(lang, `report.reason.${r}`)}
                </label>
              ))}
            </fieldset>
            <div className={account.field}>
              <label className={account.label} htmlFor={`${id}-note`}>
                {t(lang, "report.noteLabel")}
              </label>
              <textarea
                id={`${id}-note`}
                className={`${account.input} ${styles.note}`}
                maxLength={NOTE_MAX}
                placeholder={t(lang, "report.notePlaceholder")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <span className={styles.count}>{t(lang, "report.noteCount", { n: note.length })}</span>
            </div>
            {error ? (
              <p className={account.error} role="alert">
                {t(lang, error)}
              </p>
            ) : null}
            <div className={account.row}>
              <button
                type="button"
                className={`${account.btn} ${account.primary}`}
                disabled={!reason || state === "sending"}
                onClick={() => void send()}
              >
                {t(lang, state === "sending" ? "report.sending" : "report.submit")}
              </button>
              <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
                {t(lang, "case.cancel")}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
