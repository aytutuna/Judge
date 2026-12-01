"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { t, type Key } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { call, friendError, whoText, type Relation } from "@/lib/social-client";
import { PageShell } from "../account/PageShell";
import account from "../account/AccountPages.module.css";
import { Gate } from "./Gate";
import styles from "./social.module.css";

type Found = { username: string; displayName: string | null; relation: Relation };

/** /f/[code]: who the code belongs to and a button to add them. Signed out, it asks for sign-in and comes back. */
export function FriendLink({ code }: { code: string }) {
  const lang = useLang();
  return (
    <PageShell lang={lang} title={t(lang, "friends.title")}>
      <Gate lang={lang} next={`/f/${code}`}>
        <Lookup code={code} />
      </Gate>
    </PageShell>
  );
}

function Lookup({ code }: { code: string }) {
  const lang = useLang();
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void call<Found>("POST", "/api/v1/friends/code/lookup", { code }).then((r) => {
      if (!live) return;
      if (r.ok) return setFound(r.data);
      setError(r.code === "not_found" ? t(lang, "friends.code.invalid") : r.code === "own_code" ? t(lang, "friends.code.own") : friendError(lang, r, "friends.loadFailed", "friends.limit.code"));
    });
    return () => {
      live = false;
    };
  }, [code, lang]);

  async function add() {
    setBusy(true);
    const r = await call<{ state: "sent" | "friends" }>("POST", "/api/v1/friends/requests", { code });
    setBusy(false);
    if (r.ok) return setDone(r.data.state === "friends" ? "friends.requests.accepted" : "friends.sentToast");
    setError(r.code === "friend_limit" ? t(lang, "friends.limit.theirs") : friendError(lang, r, "friends.requestFailed", "friends.limit.requests"));
  }

  return (
    <section className={account.card}>
      {error ? (
        <p className={account.error} role="alert">
          {error}
        </p>
      ) : null}
      {found ? (
        <>
          <p className={styles.who}>{whoText(lang, found)}</p>
          {done ? (
            <p className={account.ok} role="status">
              {t(lang, done)}
            </p>
          ) : found.relation === "friend" ? (
            <p className={account.muted}>{t(lang, "friends.add.friends")}</p>
          ) : found.relation === "sent" ? (
            <p className={account.muted}>{t(lang, "friends.add.sent")}</p>
          ) : (
            <button type="button" className={`${account.btn} ${account.primary}`} disabled={busy} onClick={() => void add()}>
              {t(lang, "friends.add.button")}
            </button>
          )}
        </>
      ) : null}
      {error === t(lang, "friends.needProfile") || error === t(lang, "friends.needDob") ? (
        <Link href="/friends" className={`${account.btn} ${account.secondary}`}>
          {t(lang, "friends.title")}
        </Link>
      ) : null}
    </section>
  );
}
