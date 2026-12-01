"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { t, type Lang } from "@/lib/i18n";
import { call, whoText, type Friend, type FriendsHome } from "@/lib/social-client";
import { Toast, useToast } from "../Toast";
import account from "../account/AccountPages.module.css";
import styles from "./social.module.css";

type Sent = { id: string; friend: string };

/** "Send to a friend" on a case that waits for answers: a sheet with the friends and a Send button each. */
export function SendToFriend({ lang, caseId }: { lang: Lang; caseId: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [sent, setSent] = useState<Sent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, show] = useToast();
  const base = `/api/v1/friends/cases/${encodeURIComponent(caseId)}/send`;

  async function open() {
    ref.current?.showModal();
    setError(null);
    setFriends(null);
    const [home, list] = await Promise.all([call<FriendsHome>("GET", "/api/v1/friends"), call<{ sent: Sent[] }>("GET", base)]);
    if (!home.ok) return setError(t(lang, "friends.loadFailed"));
    setFriends(home.data.friends);
    setSent(list.ok ? list.data.sent : []);
  }

  async function send(f: Friend) {
    setBusy(f.id);
    setError(null);
    const r = await call<{ id: string }>("POST", base, { friend: f.id });
    setBusy(null);
    if (r.ok) {
      setSent((s) => [...s, { id: r.data.id, friend: f.username }]);
      return show(t(lang, "friends.send.sent", { username: f.username }));
    }
    setError(
      t(
        lang,
        r.code === "case_closed" || r.code === "not_found"
          ? "friends.send.closed"
          : r.code === "invalid"
            ? "friends.send.noRoom"
            : r.code === "rate_limited"
              ? "friends.send.limit"
              : "friends.send.failed",
      ),
    );
  }

  async function withdraw(s: Sent) {
    setBusy(s.id);
    const r = await call("DELETE", `${base}/${encodeURIComponent(s.id)}`);
    setBusy(null);
    if (!r.ok) return setError(t(lang, "friends.send.failed"));
    setSent((list) => list.filter((x) => x.id !== s.id));
    show(t(lang, "friends.send.withdrawn"));
  }

  return (
    <>
      <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => void open()}>
        {t(lang, "friends.send.action")}
      </button>
      <dialog ref={ref} className={account.dialog} aria-labelledby="send-friend-title">
        <h2 id="send-friend-title" className={account.dialogTitle}>
          {t(lang, "friends.send.title")}
        </h2>
        <p className={account.dialogText}>{t(lang, "friends.send.lead")}</p>
        {friends && friends.length === 0 ? (
          <p className={account.dialogText}>
            {t(lang, "friends.send.empty")}{" "}
            <Link href="/friends" className={styles.helpLink}>
              {t(lang, "friends.title")}
            </Link>
          </p>
        ) : null}
        {friends && friends.length > 0 ? (
          <ul className={styles.list}>
            {friends.map((f) => {
              const done = sent.find((s) => s.friend.toLowerCase() === f.username.toLowerCase());
              return (
                <li key={f.id} className={styles.item}>
                  <span className={styles.who}>
                    {whoText(lang, f)}
                    {done ? <span className={styles.sub}>{t(lang, "friends.send.alreadySent", { username: f.username })}</span> : null}
                  </span>
                  {done ? (
                    <button
                      type="button"
                      className={`${account.btn} ${account.secondary} ${styles.small}`}
                      disabled={busy !== null}
                      onClick={() => void withdraw(done)}
                    >
                      {t(lang, "friends.send.withdraw")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${account.btn} ${account.primary} ${styles.small}`}
                      disabled={busy !== null}
                      onClick={() => void send(f)}
                    >
                      {t(lang, "friends.list.sendCase")}
                    </button>
                  )}
                </li>
              );
            })}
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
      <Toast message={message} />
    </>
  );
}
