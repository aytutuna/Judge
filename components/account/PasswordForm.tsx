"use client";

import { useState } from "react";
import { passwordSaveErrorKey, savePassword } from "@/lib/auth-client";
import { t, type Lang } from "@/lib/i18n";
import styles from "./AccountPages.module.css";

const PASSWORD_MIN = 8;

/** Account page: change the password of an account that has one. The current
 * password is always asked for. */
export function PasswordForm({ lang }: { lang: Lang }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    if (pending) return;
    setDone(false);
    if (next.length < PASSWORD_MIN) return setError(t(lang, "signin.passwordShort"));
    setPending(true);
    setError(null);
    const res = await savePassword(next, current, lang);
    setPending(false);
    if (res.ok) {
      setCurrent("");
      setNext("");
      setDone(true);
    } else {
      setError(t(lang, passwordSaveErrorKey(res.code)));
    }
  }

  return (
    <form
      className={styles.group}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className={styles.groupTitle}>{t(lang, "settings.passwordChange")}</h2>
      <div className={`${styles.card} ${styles.inset}`}>
        <div className={styles.option}>
          <input
            className={styles.rowInput}
            type="password"
            aria-label={t(lang, "settings.passwordCurrent")}
            placeholder={t(lang, "settings.passwordCurrent")}
            autoComplete="current-password"
            required
            maxLength={128}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div className={styles.option}>
          <input
            className={styles.rowInput}
            type="password"
            aria-label={t(lang, "signin.passwordNew")}
            placeholder={t(lang, "signin.passwordNew")}
            autoComplete="new-password"
            required
            maxLength={128}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </div>
        <button type="submit" className={`${styles.option} ${styles.rowAccent}`} disabled={pending || !current || !next}>
          <span>{t(lang, "settings.passwordChange")}</span>
        </button>
      </div>
      {error ? (
        <p className={`${styles.footer} ${styles.error}`} role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className={styles.footer} role="status">
          {t(lang, "settings.passwordChanged")}
        </p>
      ) : null}
    </form>
  );
}
