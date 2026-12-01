"use client";

import { useId, useRef, useState } from "react";
import { askSignIn } from "@/lib/feedback-client";
import { t, type Lang } from "@/lib/i18n";
import { call } from "@/lib/social-client";
import { useViewer } from "@/lib/use-viewer";
import { Toast, useToast } from "../Toast";
import account from "../account/AccountPages.module.css";

export type BlockTarget = { case: string; party: "a" | "b" | "c" | "d" } | { friend: string } | { username: string };

/** A "Block" button with its confirm. `label` is the side's name or the username. */
export function BlockButton({
  lang,
  target,
  label,
  className,
  onDone,
  show: showOutside,
}: {
  lang: Lang;
  target: BlockTarget;
  label: string;
  className?: string;
  onDone?: () => void;
  /** Where "Blocked." shows when this button's row goes away with the block. */
  show?: (message: string) => void;
}) {
  const titleId = useId();
  const viewer = useViewer();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, showOwn] = useToast();
  const show = showOutside ?? showOwn;
  const side = "case" in target;

  function open() {
    if (!viewer.me?.user) return askSignIn();
    ref.current?.showModal();
  }

  async function block() {
    setBusy(true);
    setFailed(false);
    const r = await call("POST", "/api/v1/blocks", target);
    setBusy(false);
    if (!r.ok) return setFailed(true);
    ref.current?.close();
    show(t(lang, "block.done"));
    onDone?.();
  }

  return (
    <>
      <button type="button" className={className ?? account.textBtn} onClick={open}>
        {t(lang, "block.action")}
      </button>
      <dialog ref={ref} className={account.dialog} aria-labelledby={titleId} onClose={() => setFailed(false)}>
        <h2 id={titleId} className={account.dialogTitle}>
          {t(lang, side ? "block.confirmTitleSide" : "block.confirmTitle", side ? { label } : { name: label })}
        </h2>
        <p className={account.dialogText}>{t(lang, side ? "block.confirmBodySide" : "block.confirmBody")}</p>
        {failed ? (
          <p className={account.error} role="alert">
            {t(lang, "block.failed")}
          </p>
        ) : null}
        <div className={account.row}>
          <button type="button" className={`${account.btn} ${account.danger}`} disabled={busy} onClick={() => void block()}>
            {t(lang, "block.yes")}
          </button>
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
            {t(lang, "case.cancel")}
          </button>
        </div>
      </dialog>
      <Toast message={message} />
    </>
  );
}
