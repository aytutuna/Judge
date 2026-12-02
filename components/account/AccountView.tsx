"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deleteErrorKey } from "@/lib/auth-client";
import { downloadMyData } from "@/lib/feedback-client";
import { t, tWithDate, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { langTag } from "@/lib/langs";
import { storeBilling } from "@/lib/plan-billing";
import { markSignedOut, useViewer, type ViewerState } from "@/lib/use-viewer";
import styles from "./AccountPages.module.css";
import { PasswordForm } from "./PasswordForm";

/** How long the "account deleted" note stays before going home. */
const DELETED_HOLD_MS = 1800;

/** Opens the delete confirmation with focus on the safe choice. showModal()
 * would otherwise focus the first button, "Yes, delete it", and `autoFocus`
 * does not help on a client-rendered dialog. */
export function openConfirm(
  dialog: Pick<HTMLDialogElement, "showModal"> | null,
  safe: Pick<HTMLButtonElement, "focus"> | null,
): void {
  if (!dialog) return;
  dialog.showModal();
  safe?.focus();
}

const CHEVRON = "M9 6l6 6-6 6";

export function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={styles.out}>
      <path d={CHEVRON} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICONS = {
  sparkle: <path d="M12 2c.7 5.6 4.4 9.3 10 10-5.6.7-9.3 4.4-10 10-.7-5.6-4.4-9.3-10-10 5.6-.7 9.3-4.4 10-10z" fill="currentColor" />,
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth={1.8} />
      <path d="M3 10h18" stroke="currentColor" strokeWidth={1.8} />
    </>
  ),
  chart: <path d="M6 20v-7M12 20V5M18 20v-10" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" />,
};

/** A row that opens a page; with an icon, as the iPhone's plan rows have. */
export function LinkRow({ href, label, icon }: { href: string; label: string; icon?: keyof typeof ICONS }) {
  return (
    <Link href={href} className={styles.option}>
      {icon ? (
        <span className={styles.rowIcon}>
          <svg viewBox="0 0 24 24" aria-hidden>
            {ICONS[icon]}
          </svg>
          {label}
        </span>
      ) : (
        <span>{label}</span>
      )}
      <Chevron />
    </Link>
  );
}

/** What stands in for the account until there is a signed-in viewer to show:
 * the loading, failed and signed-out cards. Null once there is one. */
function noAccount(lang: Lang, viewer: ViewerState, next: string) {
  if (viewer.status === "idle" || viewer.status === "loading") {
    return (
      <div className={styles.card}>
        <p className={styles.muted} role="status">
          {t(lang, "account.loading")}
        </p>
      </div>
    );
  }
  if (viewer.status === "error" || !viewer.me) {
    return (
      <div className={styles.card}>
        <p className={styles.error} role="alert">
          {t(lang, "account.loadFailed")}
        </p>
      </div>
    );
  }
  if (!viewer.me.user) {
    return (
      <section className={`${styles.card} ${styles.inset}`}>
        <Link href={`/signin?next=${encodeURIComponent(next)}`} className={`${styles.option} ${styles.rowAccent}`}>
          <span>{t(lang, "nav.signIn")}</span>
        </Link>
        {next === "/settings" ? (
          <Link href="/pricing" className={styles.option}>
            <span className={styles.rowIcon}>
              <svg viewBox="0 0 24 24" aria-hidden>
                {ICONS.sparkle}
              </svg>
              {t(lang, "nav.pricing")}
            </span>
            <Chevron />
          </Link>
        ) : null}
      </section>
    );
  }
  return null;
}

/** The Settings account section: who is signed in (a row that opens the
 * account page), credits, the plan rows and Pricing; signed out, a Sign in
 * row and Pricing. Stateless, so tests can render each state from a mocked /me. */
export function AccountPanel({ lang, viewer }: { lang: Lang; viewer: ViewerState }) {
  const missing = noAccount(lang, viewer, "/settings");
  if (missing) return missing;
  const user = viewer.me?.user;
  if (!user) return null;

  const e = viewer.me?.entitlement;
  const sub = e?.subscription ?? null;

  return (
    <>
      <section className={`${styles.card} ${styles.inset}`}>
        <LinkRow href="/settings/account" label={t(lang, "account.signedInAs", { email: user.email })} />
        <div className={`${styles.option} ${styles.factRow}`}>
          <span>{t(lang, "account.credits")}</span>
          <span>{(e?.credits ?? 0).toLocaleString(langTag(lang))}</span>
        </div>
        {sub ? (
          <div className={`${styles.option} ${styles.factRow}`}>
            <span>{t(lang, "account.subscription")}</span>
            <span>
              {tWithDate(lang, sub.willRenew ? "account.subscriptionRenews" : "account.subscriptionUntil", sub.periodEnd)}
              <br />
              {t(lang, "account.fairUse", { used: sub.used, cap: sub.cap })}
            </span>
          </div>
        ) : null}
        {sub ? (
          <>
            <LinkRow href="/billing" label={t(lang, "billing.title")} icon="card" />
            <LinkRow href="/usage" label={t(lang, "usage.title")} icon="chart" />
          </>
        ) : (
          <LinkRow href="/upgrade" label={t(lang, "upgrade.action")} icon="sparkle" />
        )}
      </section>
      {e?.blockedReason === "fair_use" ? <p className={styles.footer}>{tWithDate(lang, "error.fair_use", e.resetsAt)}</p> : null}
    </>
  );
}

export type AccountDetailProps = {
  lang: Lang;
  viewer: ViewerState;
  deleting: boolean;
  deleted: boolean;
  deleteError: string | null;
  onDelete: (password?: string) => void;
  /** The session is too old to delete with: the dialog asks to sign in again. */
  reauth?: boolean;
  onSignInAgain?: () => void;
  exporting?: boolean;
  exportError?: boolean;
  onExport?: () => void;
};

/** /settings/account: the email, deleting the account, the data download and
 * the password. */
export function AccountDetailPanel({
  lang,
  viewer,
  deleting,
  deleted,
  deleteError,
  onDelete,
  reauth = false,
  onSignInAgain,
  exporting = false,
  exportError = false,
  onExport,
}: AccountDetailProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [password, setPassword] = useState("");
  useEffect(() => {
    if (reauth) openConfirm(dialogRef.current, cancelRef.current);
  }, [reauth]);

  if (deleted) {
    return (
      <div className={styles.card}>
        <p className={styles.ok} role="status">
          {t(lang, "account.deleted")}
        </p>
      </div>
    );
  }
  const missing = noAccount(lang, viewer, "/settings/account");
  if (missing) return missing;
  const user = viewer.me?.user;
  if (!user) return null;
  const billing = storeBilling(viewer.me?.entitlement?.subscription);

  return (
    <>
      <section className={`${styles.card} ${styles.inset}`}>
        <div className={styles.option}>
          <span>{t(lang, "account.signedInAs", { email: user.email })}</span>
        </div>
        <button
          type="button"
          className={`${styles.option} ${styles.rowDanger}`}
          disabled={deleting}
          onClick={() => openConfirm(dialogRef.current, cancelRef.current)}
        >
          <span>{t(lang, "account.delete")}</span>
        </button>
      </section>
      {deleteError && !reauth ? (
        <p className={`${styles.footer} ${styles.error}`} role="alert">
          {deleteError}
        </p>
      ) : null}

      {onExport ? (
        <>
          <section className={`${styles.card} ${styles.inset}`}>
            <button type="button" className={styles.option} disabled={exporting} onClick={onExport}>
              <span>{exporting ? t(lang, "account.exportBusy") : t(lang, "account.export")}</span>
            </button>
          </section>
          {exportError ? (
            <p className={`${styles.footer} ${styles.error}`} role="alert">
              {t(lang, "account.exportFailed")}
            </p>
          ) : null}
        </>
      ) : null}

      {viewer.me?.hasPassword ? <PasswordForm lang={lang} /> : null}

      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="delete-title" onClose={() => setPassword("")}>
        <h2 id="delete-title" className={styles.dialogTitle}>
          {t(lang, "account.deleteTitle")}
        </h2>
        <p className={styles.dialogText}>{t(lang, reauth ? "error.reauth_required" : "account.deleteConfirm")}</p>
        {billing && !reauth ? (
          <p className={styles.dialogText}>
            {t(lang, billing.store === "apple" ? "settings.deleteBillingApple" : "settings.deleteBillingGoogle")}
          </p>
        ) : null}
        {viewer.me?.hasPassword && !reauth ? (
          <input
            id="delete-password"
            className={styles.input}
            type="password"
            aria-label={t(lang, "settings.deletePassword")}
            placeholder={t(lang, "signin.password")}
            autoComplete="current-password"
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        ) : null}
        <div className={styles.dialogButtons}>
          {reauth ? (
            <button type="button" className={`${styles.btn} ${styles.dialogBtn}`} onClick={() => onSignInAgain?.()}>
              {t(lang, "nav.signIn")}
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.btn} ${styles.dialogBtn} ${styles.dialogDanger}`}
              disabled={deleting}
              onClick={() => {
                dialogRef.current?.close();
                onDelete(password || undefined);
                setPassword("");
              }}
            >
              {t(lang, "account.delete")}
            </button>
          )}
          {billing && !reauth ? (
            <a
              href={billing.manageUrl}
              className={`${styles.btn} ${styles.dialogBtn}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t(lang, "settings.manageSubscription")}
            </a>
          ) : null}
          <button
            ref={cancelRef}
            type="button"
            className={`${styles.btn} ${styles.dialogBtn}`}
            onClick={() => dialogRef.current?.close()}
          >
            {t(lang, "account.deleteCancel")}
          </button>
        </div>
      </dialog>
    </>
  );
}

/** Plan, credits and monthly allowance: the Settings page's account section. */
export function AccountSection() {
  return <AccountPanel lang={useLang()} viewer={useViewer()} />;
}

/** Sign out, the last row of Settings; nothing while signed out. */
export function SignOutRow() {
  const lang = useLang();
  const viewer = useViewer();
  if (!viewer.me?.user) return null;

  async function signOut() {
    try {
      const { signOut: run } = await import("@/lib/auth-client");
      await run();
    } finally {
      markSignedOut();
    }
  }

  return (
    <section className={`${styles.card} ${styles.inset}`}>
      <button type="button" className={styles.option} onClick={() => void signOut()}>
        <span>{t(lang, "account.signOut")}</span>
      </button>
    </section>
  );
}

/** The account page's own state: the delete request and what follows it. */
export function AccountDetailSection() {
  const lang = useLang();
  const router = useRouter();
  const viewer = useViewer();
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [reauth, setReauth] = useState(false);

  useEffect(() => {
    if (!deleted) return;
    const id = setTimeout(() => router.replace("/"), DELETED_HOLD_MS);
    return () => clearTimeout(id);
  }, [deleted, router]);

  async function exportData() {
    setExporting(true);
    setExportError(false);
    setExportError(!(await downloadMyData()));
    setExporting(false);
  }

  async function signInAgain() {
    try {
      const { signOut: run } = await import("@/lib/auth-client");
      await run();
    } finally {
      markSignedOut();
    }
    router.push("/signin?next=%2Fsettings%2Faccount");
  }

  async function remove(password?: string) {
    setDeleting(true);
    setDeleteError(null);
    setReauth(false);
    const { deleteAccount } = await import("@/lib/auth-client");
    const res = await deleteAccount(password);
    setDeleting(false);
    if (res.ok) {
      setDeleted(true);
      markSignedOut();
      return;
    }
    // Signed out meanwhile: the panel itself switches to the sign-in prompt.
    if (res.code === "signin_required") markSignedOut();
    else if (res.code === "reauth_required" && viewer.me?.hasPassword !== true) setReauth(true);
    else setDeleteError(t(lang, deleteErrorKey(res.code, viewer.me?.hasPassword === true)));
  }

  return (
    <AccountDetailPanel
      lang={lang}
      viewer={viewer}
      deleting={deleting}
      deleted={deleted}
      deleteError={deleteError}
      onDelete={(password) => void remove(password)}
      reauth={reauth}
      onSignInAgain={() => void signInAgain()}
      exporting={exporting}
      exportError={exportError}
      onExport={() => void exportData()}
    />
  );
}
