"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { track } from "@/lib/analytics/client";
import { useViewer } from "@/lib/use-viewer";
import { t, type Lang } from "@/lib/i18n";
import { stripLeadingEmoji } from "@/lib/text";
import { ShareDialog, type OwnerShare } from "./ShareDialog";
import styles from "./verdict/verdict.module.css";

function subscribeNever(): () => void {
  return () => {};
}
function canNativeShare(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}
function serverCanShare(): boolean {
  return false;
}

/** Whether a share or copy opens the names dialog first. Asked once per
 * verdict: not when the names were saved in this page view
 * (`confirmedHere`), saved before on any device (the server remembers it,
 * even when the writer kept the label or switched names off), or the
 * writer's own name is already chosen. Never for public viewers, nor for a
 * teen account (names stay off, so there is nothing to ask). Pure. */
export function needsNamesPrompt(owner: OwnerShare | undefined, confirmedHere: boolean, teen = false): boolean {
  return Boolean(owner) && !teen && !confirmedHere && !owner?.namesConfirmed && owner?.display.a == null;
}

/** The row at the top right of a verdict: a filled "Share" (the browser's
 * share sheet, a plain copy where it has none) and, for everyone but the
 * verdict's writer (who has the appeal button below the verdict), an outlined
 * "Copy link". The native share only appears after hydration so server and
 * client markup agree. For the writer (`owner`), the first share or copy
 * opens the names dialog first (how they appear, the others' names, names on
 * or off), then goes on with the share; public viewers get the buttons alone. */
export function ShareButtons({
  shareId,
  title,
  lang,
  owner,
  writer = false,
}: {
  shareId: string;
  title: string;
  lang: Lang;
  owner?: OwnerShare;
  writer?: boolean;
}) {
  const nativeShare = useSyncExternalStore(subscribeNever, canNativeShare, serverCanShare);
  const [copied, setCopied] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const needsNames = needsNamesPrompt(owner, confirmed, useViewer().me?.age?.teen === true);

  function withNames(action: () => void) {
    if (!needsNames) return action();
    pending.current = action;
    setDialogOpen(true);
  }

  const url = () => `${window.location.origin}/v/${shareId}`;

  async function copyLink() {
    track("share_tapped");
    await copy();
  }

  async function copy() {
    const link = url();
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(t(lang, "copyPrompt"), link);
    }
  }

  async function share() {
    track("share_tapped");
    try {
      await navigator.share({ title, text: t(lang, "shareText"), url: url() });
    } catch (e) {
      // Dismissing the share sheet rejects with AbortError; nothing to do.
      // NotAllowedError: the names dialog used up the tap, so copy instead.
      if (e instanceof DOMException && e.name === "NotAllowedError") await copy();
    }
  }

  const shareIcon = (
    <svg viewBox="0 0 16 16" aria-hidden>
      <path
        d="M8 10V2.5M5 5.2 8 2.2l3 3M4 8H3.5A1.5 1.5 0 0 0 2 9.5v3A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-3A1.5 1.5 0 0 0 12.5 8H12"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
  const checkIcon = (
    <svg viewBox="0 0 16 16" aria-hidden>
      <path
        d="M3.5 8.4 6.6 11.4 12.6 4.9"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
  const linkIcon = (
    <svg viewBox="0 0 16 16" aria-hidden>
      <path
        d="M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </svg>
  );
  const sharePastes = !nativeShare;

  return (
    <div className={styles.actions}>
      <button
        type="button"
        onClick={() => withNames(() => void (nativeShare ? share() : copyLink()))}
        className={styles.btn}
      >
        {copied && sharePastes ? checkIcon : shareIcon}
        <span aria-live={sharePastes ? "polite" : undefined}>
          {stripLeadingEmoji(t(lang, copied && sharePastes ? "copied" : "share"))}
        </span>
      </button>
      {writer ? null : (
        <button
          type="button"
          onClick={() => withNames(() => void copyLink())}
          className={`${styles.btn} ${styles.btnOutline}`}
        >
          {copied ? checkIcon : linkIcon}
          <span aria-live="polite">{stripLeadingEmoji(copied ? t(lang, "copied") : t(lang, "copyLink"))}</span>
        </button>
      )}
      {owner ? (
        <ShareDialog
          open={dialogOpen}
          lang={lang}
          owner={owner}
          saveLabel={t(lang, "names.saveShare")}
          onClose={() => setDialogOpen(false)}
          onDone={() => {
            setConfirmed(true);
            const action = pending.current;
            pending.current = null;
            action?.();
          }}
        />
      ) : null}
    </div>
  );
}
