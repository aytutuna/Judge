"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, t } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { call, type BlockRow } from "@/lib/social-client";
import { PageShell } from "../account/PageShell";
import { Toast, useToast } from "../Toast";
import account from "../account/AccountPages.module.css";
import { Gate } from "./Gate";
import styles from "./social.module.css";

/** /settings/blocked: who the account blocked, with Unblock. */
export function BlockedView() {
  const lang = useLang();
  const [rows, setRows] = useState<BlockRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [asking, setAsking] = useState<BlockRow | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, show] = useToast();
  const ref = useRef<HTMLDialogElement>(null);

  const load = useCallback(async () => {
    const r = await call<{ blocks: BlockRow[] }>("GET", "/api/v1/blocks");
    setLoadFailed(!r.ok);
    if (r.ok) setRows(r.data.blocks);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once on mount
    void load();
  }, [load]);

  const nameOf = (b: BlockRow) => b.label ?? t(lang, "block.listFrom");

  async function unblock() {
    if (!asking) return;
    const r = await call("DELETE", `/api/v1/blocks/${encodeURIComponent(asking.id)}`);
    if (!r.ok) return setFailed(true);
    ref.current?.close();
    setRows((rs) => rs?.filter((b) => b.id !== asking.id) ?? null);
    show(t(lang, "block.unblocked"));
  }

  return (
    <PageShell lang={lang} title={t(lang, "block.listTitle")} back="/settings">
      <Gate lang={lang} next="/settings/blocked">
        <section className={`${account.card} ${account.inset}`}>
          {loadFailed ? (
            <p className={account.error} role="alert">
              {t(lang, "account.loadFailed")}
            </p>
          ) : rows === null ? null : rows.length === 0 ? (
            <p className={account.muted}>{t(lang, "block.listEmpty")}</p>
          ) : (
            <ul className={styles.list}>
              {rows.map((b) => (
                <li key={b.id} className={styles.item}>
                  <span className={styles.who}>
                    {nameOf(b)}
                    <span className={styles.sub}>{t(lang, "block.since", { date: formatDate(lang, b.createdAt) ?? "" })}</span>
                  </span>
                  <button
                    type="button"
                    className={`${account.btn} ${account.secondary} ${styles.small}`}
                    onClick={() => {
                      setAsking(b);
                      setFailed(false);
                      ref.current?.showModal();
                    }}
                  >
                    {t(lang, "block.unblock")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </Gate>
      <dialog ref={ref} className={account.dialog} aria-labelledby="unblock-title" onClose={() => setAsking(null)}>
        <h2 id="unblock-title" className={account.dialogTitle}>
          {t(lang, "block.unblockConfirm", { name: asking ? nameOf(asking) : "" })}
        </h2>
        <p className={account.dialogText}>{t(lang, "block.unblockBody")}</p>
        {failed ? (
          <p className={account.error} role="alert">
            {t(lang, "block.unblockFailed")}
          </p>
        ) : null}
        <div className={account.row}>
          <button type="button" className={`${account.btn} ${account.primary}`} onClick={() => void unblock()}>
            {t(lang, "block.unblock")}
          </button>
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
            {t(lang, "case.cancel")}
          </button>
        </div>
      </dialog>
      <Toast message={message} />
    </PageShell>
  );
}
