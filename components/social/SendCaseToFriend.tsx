"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { HistoryResponse, HistoryRow } from "@/lib/history-types";
import { t, type Lang } from "@/lib/i18n";
import { call, sendErrorKey, whoText, type Friend } from "@/lib/social-client";
import { fromRow } from "../shell/useHistory";
import account from "../account/AccountPages.module.css";
import styles from "./social.module.css";

const MAX_PAGES = 5;

/** "Send a case" on a friend: the cases of yours that still wait for answers, each with a Send button. */
export function SendCaseToFriend({ lang, friend, show }: { lang: Lang; friend: Friend; show: (m: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function open() {
    ref.current?.showModal();
    setError(null);
    setRows(null);
    const found: HistoryRow[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r: Awaited<ReturnType<typeof call<HistoryResponse>>> = await call<HistoryResponse>(
        "GET",
        `/api/v1/me/history?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      if (!r.ok) return setError(t(lang, "shell.loadFailed"));
      found.push(...r.data.items.filter((i) => i.kind === "case" && i.role === "owner" && i.state === "waiting" && !i.removed));
      cursor = r.data.next;
      if (!cursor) break;
    }
    setRows(found);
  }

  async function send(row: HistoryRow) {
    setBusy(row.id);
    setError(null);
    const r = await call("POST", `/api/v1/friends/cases/${encodeURIComponent(row.id)}/send`, { friend: friend.id });
    setBusy(null);
    if (r.ok) {
      ref.current?.close();
      return show(t(lang, "friends.send.sent", { username: friend.username }));
    }
    setError(t(lang, sendErrorKey(r.code)));
  }

  return (
    <>
      <button type="button" className={account.textBtn} onClick={() => void open()}>
        {t(lang, "friends.list.sendCase")}
      </button>
      <dialog ref={ref} className={account.dialog} aria-labelledby={`send-case-${friend.id}`}>
        <h2 id={`send-case-${friend.id}`} className={account.dialogTitle}>
          {whoText(lang, friend)}
        </h2>
        {rows && rows.length === 0 ? (
          <p className={account.dialogText}>
            <Link href="/" className={styles.helpLink}>
              {t(lang, "shell.new")}
            </Link>
          </p>
        ) : null}
        {rows && rows.length > 0 ? (
          <ul className={styles.list}>
            {rows.map((row) => (
              <li key={row.id} className={`${styles.item} ${styles.sendItem}`}>
                <span className={styles.who}>{fromRow(row).title ?? t(lang, "shell.untitled")}</span>
                <button
                  type="button"
                  className={`${account.btn} ${account.secondary} ${styles.small}`}
                  disabled={busy !== null}
                  onClick={() => void send(row)}
                >
                  {t(lang, "friends.list.sendCase")}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p className={account.error} role="alert">
            {error}
          </p>
        ) : null}
        <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
          {t(lang, "judging.close")}
        </button>
      </dialog>
    </>
  );
}
