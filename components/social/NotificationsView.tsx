"use client";

import { useEffect, useRef, useState } from "react";
import { t, type Key } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import { call } from "@/lib/social-client";
import { useViewer } from "@/lib/use-viewer";
import { PageShell } from "../account/PageShell";
import account from "../account/AccountPages.module.css";
import { Gate } from "./Gate";
import styles from "./social.module.css";

type Channel = "push" | "email";
type EventName = "answered" | "verdict" | "failed" | "friend_request" | "accepted" | "friend_case";
type Events = Record<EventName, Record<Channel, boolean>>;
type Patch = Partial<Record<EventName, Partial<Record<Channel, boolean>>>>;

/** The failed row has no email. */
const noEmail = (row: { events: EventName[] }) => row.events.includes("failed");

/** Each row's events. Friend requests also covers the accepted notice. */
const ROWS: { label: Key; events: EventName[] }[] = [
  { label: "notify.answered", events: ["answered"] },
  { label: "notify.verdict", events: ["verdict"] },
  { label: "notify.failed", events: ["failed"] },
  { label: "notify.friendRequest", events: ["friend_request", "accepted"] },
  { label: "notify.friendCase", events: ["friend_case"] },
];

/** /settings/notifications: which events send a push and which send an email. */
export function NotificationsView() {
  const lang = useLang();
  const viewer = useViewer();
  const pushOn = viewer.config?.features?.push === true;
  const signedIn = Boolean(viewer.me?.user);
  const [events, setEvents] = useState<Events | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // One PATCH at a time: taps made while it runs queue up and go out together.
  const confirmed = useRef<Events | null>(null);
  const queued = useRef<Patch>({});
  const sending = useRef(false);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void call<{ events: Events }>("GET", "/api/v1/me/push").then((r) => {
      if (!live) return;
      setLoadFailed(!r.ok);
      if (r.ok) {
        confirmed.current = r.data.events;
        setEvents(r.data.events);
      }
    });
    return () => {
      live = false;
    };
  }, [signedIn]);

  // A row reads on only when all of its events are on.
  const isOn = (row: (typeof ROWS)[number], c: Channel) => events !== null && row.events.every((e) => events[e][c]);

  async function flush() {
    if (sending.current) return;
    sending.current = true;
    while (Object.keys(queued.current).length > 0) {
      const patch = queued.current;
      queued.current = {};
      const r = await call<{ events: Events }>("PATCH", "/api/v1/me/push", { events: patch });
      if (r.ok) {
        confirmed.current = r.data.events;
        // Newer taps are still queued: keep showing them until they are saved.
        if (Object.keys(queued.current).length === 0) setEvents(r.data.events);
      } else {
        queued.current = {};
        setEvents(confirmed.current);
        setSaveFailed(true);
      }
    }
    sending.current = false;
  }

  function change(row: (typeof ROWS)[number], c: Channel, on: boolean) {
    if (!events) return;
    setSaveFailed(false);
    setEvents((prev) => prev && ({ ...prev, ...Object.fromEntries(row.events.map((e) => [e, { ...prev[e], [c]: on }])) } as Events));
    for (const e of row.events) queued.current[e] = { ...queued.current[e], [c]: on };
    void flush();
  }

  return (
    <PageShell lang={lang} title={t(lang, "settings.notifications")} back="/settings">
      <Gate lang={lang} next="/settings/notifications">
        <section className={`${account.card} ${account.inset}`}>
          {loadFailed ? (
            <p className={account.error} role="alert">
              {t(lang, "account.loadFailed")}
            </p>
          ) : events === null ? null : (
            <div className={styles.cols}>
              <span />
              {pushOn ? <span className={styles.colHead}>{t(lang, "notify.column.push")}</span> : <span />}
              <span className={styles.colHead}>{t(lang, "notify.column.email")}</span>
              {ROWS.filter((row) => pushOn || !noEmail(row)).map((row) => (
                <Row key={row.label} lang={lang} row={row} pushOn={pushOn} isOn={isOn} change={change} />
              ))}
            </div>
          )}
          {saveFailed ? (
            <p className={account.error} role="alert">
              {t(lang, "notify.failedSave")}
            </p>
          ) : null}
        </section>
        <p className={account.small}>{t(lang, "notify.footer")}</p>
      </Gate>
    </PageShell>
  );
}

function Row({
  lang,
  row,
  pushOn,
  isOn,
  change,
}: {
  lang: ReturnType<typeof useLang>;
  row: (typeof ROWS)[number];
  pushOn: boolean;
  isOn: (row: (typeof ROWS)[number], c: Channel) => boolean;
  change: (row: (typeof ROWS)[number], c: Channel, on: boolean) => void;
}) {
  const label = t(lang, row.label);
  const cell = (c: Channel) => (
    <span className={`${styles.switchCell} ${account.switchRow}`}>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        aria-label={`${label}: ${t(lang, c === "push" ? "notify.column.push" : "notify.column.email")}`}
        checked={isOn(row, c)}
        onChange={(e) => change(row, c, e.target.checked)}
      />
    </span>
  );
  return (
    <div className={styles.colRow}>
      <span>{label}</span>
      {pushOn ? cell("push") : <span />}
      {noEmail(row) ? <span /> : cell("email")}
    </div>
  );
}
