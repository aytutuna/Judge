"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { refreshViewer, useViewer } from "@/lib/use-viewer";
import { formatDate, t, type Key, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/lang";
import {
  call,
  friendError,
  requestLimitKey,
  waitText,
  whoText,
  type Friend,
  type FriendCase,
  type FriendProfile,
  type FriendsHome,
  type IncomingRequest,
  type OutgoingRequest,
  type Relation,
} from "@/lib/social-client";
import { PageShell } from "../account/PageShell";
import { Toast, useToast } from "../Toast";
import account from "../account/AccountPages.module.css";
import { Gate } from "./Gate";
import { BlockButton } from "./BlockButton";
import { ReportButton } from "./ReportDialog";
import { SendCaseToFriend } from "./SendCaseToFriend";
import styles from "./social.module.css";

const NEAR_CAP = 250;
const DISPLAY_NAME_MAX = 30;

type Failure = Extract<Awaited<ReturnType<typeof call>>, { ok: false }>;

/** What the page loads: the Friends home, the requests and the cases from friends. */
type Data = {
  home: FriendsHome;
  incoming: IncomingRequest[];
  outgoing: OutgoingRequest[];
  cases: FriendCase[];
};

/** /friends (and /friends/requests and /friends/cases, which put their section first). */
export function FriendsView({ focus }: { focus?: "requests" | "cases" }) {
  const lang = useLang();
  return (
    <PageShell lang={lang} title={t(lang, "friends.title")}>
      <Gate lang={lang} next={focus ? `/friends/${focus}` : "/friends"}>
        <Friends key={focus ?? "all"} lang={lang} focus={focus} />
      </Gate>
    </PageShell>
  );
}

function Friends({ lang, focus }: { lang: Lang; focus?: "requests" | "cases" }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [problem, setProblem] = useState<Key | null>(null);
  const [message, show] = useToast();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const editBtn = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const [removing, setRemoving] = useState<Friend | null>(null);
  const removeRef = useRef<HTMLDialogElement>(null);
  const leaveRef = useRef<HTMLDialogElement>(null);
  const [leaveFailed, setLeaveFailed] = useState(false);

  const load = useCallback(async () => {
    const home = await call<FriendsHome>("GET", `/api/v1/friends?lang=${lang}`);
    if (!home.ok) {
      setProblem(home.code === "age_unconfirmed" ? "friends.needDob" : home.code?.startsWith("age_") ? "friends.gateHeld" : "friends.loadFailed");
      return;
    }
    setProblem(null);
    if (!home.data.profile) return setData({ home: home.data, incoming: [], outgoing: [], cases: [] });
    const [req, cases] = await Promise.all([
      call<{ incoming: IncomingRequest[]; outgoing: OutgoingRequest[] }>("GET", "/api/v1/friends/requests"),
      call<{ cases: FriendCase[] }>("GET", "/api/v1/friends/cases"),
    ]);
    setData({
      home: home.data,
      incoming: req.ok ? req.data.incoming : [],
      outgoing: req.ok ? req.data.outgoing : [],
      cases: cases.ok ? cases.data.cases : [],
    });
    if (!req.ok || !cases.ok) setProblem("friends.loadFailed");
  }, [lang]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once on mount
    void load();
  }, [load]);
  // The date-of-birth step finishing changes the viewer's age: load Friends again then.
  const needsDob = useViewer().me?.age?.needsDob ?? null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reloads once the date is given
    if (needsDob === false && problem === "friends.needDob") void load();
  }, [needsDob, problem, load]);

  useEffect(() => {
    if (wasEditing.current && !editing) editBtn.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (problem && !data) {
    return (
      <section className={`${account.card} ${account.flat}`}>
        <p className={problem === "friends.loadFailed" ? account.error : account.muted} role="alert">
          {t(lang, problem)}
        </p>
        {problem === "friends.loadFailed" ? (
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => void load()}>
            {t(lang, "case.retry")}
          </button>
        ) : null}
        {problem === "friends.needDob" ? (
          <button type="button" className={`${account.btn} ${account.primary}`} onClick={() => void refreshViewer()}>
            {t(lang, "age.title")}
          </button>
        ) : null}
      </section>
    );
  }
  if (!data) return null;
  const profile = data.home.profile;
  if (!profile) {
    return (
      <>
        <section className={`${account.card} ${account.flat}`}>
          <p className={styles.plain}>{t(lang, "friends.intro")}</p>
          <ProfileForm lang={lang} profile={null} onSaved={() => void load()} submit="friends.join" />
        </section>
      </>
    );
  }

  const friends = data.home.friends;
  const sections: Record<string, ReactNode> = {
    requests: (
      <RequestsSection key="requests" lang={lang} data={data} reload={load} show={show} />
    ),
    cases: (
      <CasesSection
        key="cases"
        lang={lang}
        cases={data.cases}
        reload={load}
        show={show}
        open={(invite) => router.push(`/r/${encodeURIComponent(invite)}`)}
      />
    ),
    code: <CodeSection key="code" lang={lang} show={show} />,
    list: (
      <section key="list" className={account.group}>
        <h2 className={account.groupTitle}>
          {t(lang, "friends.list.title")}
          {friends.length >= NEAR_CAP ? ` · ${t(lang, "friends.list.count", { n: friends.length })}` : ""}
        </h2>
        <div className={`${account.card} ${account.flat}`}>
          {friends.length === 0 ? (
            <p className={account.muted}>{t(lang, "friends.list.empty")}</p>
          ) : (
            <ul className={styles.list}>
              {friends.map((f) => (
                <FriendRow
                  key={f.id}
                  lang={lang}
                  friend={f}
                  onRemove={() => {
                    setRemoving(f);
                    removeRef.current?.showModal();
                  }}
                  onBlocked={() => void load()}
                  show={show}
                />
              ))}
            </ul>
          )}
        </div>
      </section>
    ),
  };
  const order = focus === "cases" ? ["cases", "requests", "list", "code"] : focus === "requests" ? ["requests", "cases", "list", "code"] : ["code", "requests", "cases", "list"];

  async function remove() {
    if (!removing) return;
    const r = await call("DELETE", `/api/v1/friends/${encodeURIComponent(removing.id)}`);
    removeRef.current?.close();
    if (r.ok) show(t(lang, "friends.list.removed"));
    else show(t(lang, "friends.requests.failed"));
    void load();
  }
  async function leave() {
    setLeaveFailed(false);
    const r = await call("DELETE", "/api/v1/friends/profile");
    if (!r.ok) return setLeaveFailed(true);
    leaveRef.current?.close();
    setEditing(false);
    setAdding(false);
    void load();
  }

  return (
    <>
      {problem ? (
        <p className={account.error} role="alert">
          {t(lang, problem)}
        </p>
      ) : null}
      <section className={`${account.card} ${account.flat} ${styles.noGap}`}>
        <p className={`${styles.who} ${styles.whoRow}`}>{whoText(lang, profile)}</p>
        {editing ? (
          <ProfileForm
            lang={lang}
            profile={profile}
            onSaved={() => {
              setEditing(false);
              show(t(lang, "friends.profileSaved"));
              void load();
            }}
            submit="friends.save"
          />
        ) : (
          <>
            <button
              ref={editBtn}
              type="button"
              className={`${account.textBtn} ${styles.rowBtn}`}
              onClick={() => {
                setAdding(false);
                setEditing(true);
              }}
            >
              {t(lang, "friends.profileEdit")}
            </button>
            <button type="button" className={`${account.textBtn} ${styles.rowBtn}`} aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
              {t(lang, "friends.add")}
            </button>
          </>
        )}
      </section>
      {adding && !editing ? <AddSection lang={lang} data={data} reload={load} show={show} /> : null}
      {order.map((k) => sections[k])}
      {editing ? null : (
        <section className={`${account.card} ${account.flat} ${styles.noGap}`}>
          <button
            type="button"
            className={`${account.textBtn} ${account.dangerText} ${styles.rowBtn}`}
            onClick={() => {
              setLeaveFailed(false);
              leaveRef.current?.showModal();
            }}
          >
            {t(lang, "friends.leave")}
          </button>
        </section>
      )}

      <dialog ref={removeRef} className={account.dialog} aria-labelledby="unfriend-title" onClose={() => setRemoving(null)}>
        <h2 id="unfriend-title" className={account.dialogTitle}>
          {t(lang, "friends.list.unfriend")}
        </h2>
        <p className={account.dialogText}>
          {t(lang, "friends.list.unfriendConfirm", { username: removing?.username ?? "" })} {t(lang, "friends.list.unfriendBody")}
        </p>
        <div className={account.row}>
          <button type="button" className={`${account.btn} ${account.danger}`} onClick={() => void remove()}>
            {t(lang, "friends.list.unfriendYes")}
          </button>
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => removeRef.current?.close()}>
            {t(lang, "case.cancel")}
          </button>
        </div>
      </dialog>
      <dialog ref={leaveRef} className={account.dialog} aria-labelledby="leave-title">
        <h2 id="leave-title" className={account.dialogTitle}>
          {t(lang, "friends.leave")}
        </h2>
        <p className={account.dialogText}>{t(lang, "friends.leaveConfirm")}</p>
        {leaveFailed ? (
          <p className={account.error} role="alert">
            {t(lang, "friends.leaveFailed")}
          </p>
        ) : null}
        <div className={account.row}>
          <button type="button" className={`${account.btn} ${account.danger}`} onClick={() => void leave()}>
            {t(lang, "friends.leaveYes")}
          </button>
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => leaveRef.current?.close()}>
            {t(lang, "case.cancel")}
          </button>
        </div>
      </dialog>
      <Toast message={message} />
    </>
  );
}

/** Joins Friends (no profile yet) or edits the username and name. */
function ProfileForm({
  lang,
  profile,
  onSaved,
  submit,
}: {
  lang: Lang;
  profile: FriendProfile | null;
  onSaved: () => void;
  submit: Key;
}) {
  const [username, setUsername] = useState(profile?.username ?? "");
  const [name, setName] = useState(profile?.displayName ?? "");
  const [free, setFree] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = profile === null || username !== profile.username;

  // Whether a new username is free, once the typing pauses.
  useEffect(() => {
    if (!changed || username.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      void call<{ available: boolean }>("GET", `/api/v1/friends/username?name=${encodeURIComponent(username)}`).then((r) => {
        if (live) setFree(r.ok && r.data.available ? username : null);
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [username, changed]);

  async function save() {
    setError(null);
    if ([...name.normalize("NFC").replace(/ +/g, " ").trim()].length > DISPLAY_NAME_MAX) return setError(t(lang, "friends.name.tooLong", { n: DISPLAY_NAME_MAX }));
    setBusy(true);
    const body: { username?: string; displayName?: string } = {};
    if (changed) body.username = username;
    if (name.trim() !== (profile?.displayName ?? "")) body.displayName = name.trim();
    if (Object.keys(body).length === 0) {
      setBusy(false);
      return onSaved();
    }
    const r = await call("PUT", `/api/v1/friends/profile?lang=${lang}`, body);
    setBusy(false);
    if (r.ok) return onSaved();
    setError(profileError(lang, r));
  }

  return (
    <form
      className={account.field}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className={styles.eyebrow} htmlFor="friends-username">
        {t(lang, "friends.usernameLabel")}
      </label>
      <input
        id="friends-username"
        className={account.input}
        value={username}
        maxLength={20}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => {
          setUsername(e.target.value);
          setFree(null);
        }}
      />
      <span className={account.small}>
        {free && free === username ? t(lang, "friends.available", { username: free }) : t(lang, "friends.usernameHint")}
      </span>
      <label className={styles.eyebrow} htmlFor="friends-name">
        {t(lang, "friends.nameLabel")}
      </label>
      <input
        id="friends-name"
        className={account.input}
        value={name}
        autoComplete="off"
        onChange={(e) => setName(e.target.value)}
      />
      <span className={account.small}>{t(lang, "friends.nameHint")}</span>
      <span className={account.small}>{t(lang, "friends.nameNote")}</span>
      {error ? (
        <p className={account.error} role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className={`${account.btn} ${account.primary}`} disabled={busy || username.length < 3}>
        {t(lang, submit)}
      </button>
    </form>
  );
}

function profileError(lang: Lang, r: Failure): string {
  switch (r.code) {
    case "username_invalid":
      return t(lang, "friends.username.invalid");
    case "username_unavailable":
      return t(lang, "friends.username.unavailable");
    case "username_taken":
      return t(lang, "friends.username.taken");
    case "username_wait":
      return t(lang, "friends.wait", { time: waitText(lang, null, r.retryAfterSec) });
    case "invalid":
      return t(lang, "friends.name.unavailable");
    default:
      return friendError(lang, r, "friends.requests.failed", "friends.limit.profile");
  }
}

function FriendRow({
  lang,
  friend,
  onRemove,
  onBlocked,
  show,
}: {
  lang: Lang;
  friend: Friend;
  onRemove: () => void;
  onBlocked: () => void;
  show: (m: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className={styles.item}>
      <span className={styles.who}>
        {whoText(lang, friend)}
        <span className={styles.sub}>{t(lang, "friends.list.since", { date: formatDate(lang, friend.since) ?? "" })}</span>
      </span>
      <button
        type="button"
        className={`${account.btn} ${account.secondary} ${styles.small}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t(lang, "friends.list.manage")}
      </button>
      {open ? (
        <div className={styles.actionRow}>
          <button type="button" className={account.textBtn} onClick={onRemove}>
            {t(lang, "friends.list.unfriend")}
          </button>
          <BlockButton lang={lang} target={{ friend: friend.id }} label={friend.username} onDone={onBlocked} show={show} />
          <SendCaseToFriend lang={lang} friend={friend} show={show} />
          <ReportButton lang={lang} target={{ type: "person", friend: friend.id }} name={friend.username} />
        </div>
      ) : null}
    </li>
  );
}

type Shared = { lang: Lang; reload: () => Promise<void>; show: (m: string) => void };

function RequestsSection({ lang, data, reload, show }: Shared & { data: Data }) {
  const act = async (method: string, path: string, done: Key) => {
    const r = await call(method, path);
    show(t(lang, r.ok ? done : r.code === "not_found" ? "friends.requests.gone" : "friends.requests.failed"));
    void reload();
  };
  const base = "/api/v1/friends/requests/";
  return (
    <section className={account.group}>
      <h2 className={account.groupTitle}>{t(lang, "friends.requests.title")}</h2>
      <div className={`${account.card} ${account.flat}`}>
        {data.incoming.length === 0 && data.outgoing.length === 0 ? (
          <p className={account.muted}>{t(lang, "friends.requests.empty")}</p>
        ) : null}
        {data.incoming.length > 0 ? (
          <ul className={styles.list}>
            {data.incoming.map((q) => (
              <li key={q.id} className={`${styles.item} ${styles.stack}`}>
                <span className={styles.who}>
                  {whoText(lang, q)}
                  {q.via === "code" ? <span className={styles.sub}>{t(lang, "friends.requests.via.code")}</span> : null}
                </span>
                <span className={styles.actions}>
                  <button
                    type="button"
                    className={`${account.btn} ${account.secondary} ${styles.small}`}
                    onClick={() => void act("POST", `${base}${encodeURIComponent(q.id)}/accept`, "friends.requests.accepted")}
                  >
                    {t(lang, "friends.requests.accept")}
                  </button>
                  <button
                    type="button"
                    className={`${account.btn} ${account.secondary} ${styles.small}`}
                    onClick={() => void act("POST", `${base}${encodeURIComponent(q.id)}/decline`, "friends.requests.declined")}
                  >
                    {t(lang, "friends.requests.decline")}
                  </button>
                </span>
                <div className={styles.actionRow}>
                  <BlockButton lang={lang} target={{ username: q.username }} label={q.username} onDone={() => void reload()} show={show} />
                  <ReportButton lang={lang} target={{ type: "person", request: q.id }} name={q.username} />
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {data.outgoing.length > 0 ? (
          <>
            <h3 className={styles.eyebrow}>{t(lang, "friends.requests.sentTitle")}</h3>
            <ul className={styles.list}>
              {data.outgoing.map((q) => (
                <li key={q.id} className={styles.item}>
                  <span className={styles.who}>{whoText(lang, q)}</span>
                  <button
                    type="button"
                    className={`${account.btn} ${account.secondary} ${styles.small}`}
                    onClick={() => void act("DELETE", `${base}${encodeURIComponent(q.id)}`, "friends.requests.cancelled")}
                  >
                    {t(lang, "friends.requests.cancel")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </section>
  );
}

function CasesSection({
  lang,
  cases,
  reload,
  show,
  open,
}: Shared & { cases: FriendCase[]; open: (invite: string) => void }) {
  async function openCase(c: FriendCase) {
    const r = await call<{ invite: string }>("POST", `/api/v1/friends/cases/${encodeURIComponent(c.id)}/open`);
    if (r.ok) return open(r.data.invite);
    show(t(lang, r.code === "case_closed" || r.code === "case_expired" || r.code === "removed" || r.code === "not_found" ? "friends.cases.closed" : "friends.requests.failed"));
    void reload();
  }
  async function decline(c: FriendCase) {
    const r = await call("POST", `/api/v1/friends/cases/${encodeURIComponent(c.id)}/decline`);
    show(t(lang, r.ok ? "friends.cases.declined" : "friends.cases.closed"));
    void reload();
  }
  return (
    <section className={account.group}>
      <h2 className={account.groupTitle}>{t(lang, "friends.cases.title")}</h2>
      <div className={`${account.card} ${account.flat}`}>
        {cases.length === 0 ? (
          <p className={account.muted}>{t(lang, "friends.cases.empty")}</p>
        ) : (
          <ul className={styles.list}>
            {cases.map((c) => (
              <li key={c.id} className={`${styles.item} ${styles.stack}`}>
                <span className={styles.who}>
                  {t(lang, "friends.cases.from", { username: whoText(lang, { username: c.from, displayName: c.fromDisplayName }) })}
                  <span className={styles.sub}>
                    {t(lang, "friends.cases.sides", { n: c.sides })} · {t(lang, "friends.cases.expires", { date: formatDate(lang, c.expiresAt) ?? "" })}
                  </span>
                </span>
                <span className={styles.actions}>
                  <button type="button" className={`${account.btn} ${account.secondary} ${styles.small}`} onClick={() => void openCase(c)}>
                    {t(lang, "friends.cases.open")}
                  </button>
                  <button type="button" className={`${account.btn} ${account.secondary} ${styles.small}`} onClick={() => void decline(c)}>
                    {t(lang, "friends.cases.decline")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

type Found = { username: string; displayName: string | null; relation: Relation };

/** Adds a friend by exact username, or by a code someone shared. */
function AddSection({ lang, data, reload, show }: Shared & { data: Data }) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<Found | null | undefined>(undefined);
  const [code, setCode] = useState("");
  const [byCode, setByCode] = useState<Found | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = data.home.profile?.username.toLowerCase();

  const sendError = (r: Failure) => {
    if (r.code === "friend_limit") return t(lang, requestLimitKey(data.home.friends.length));
    return friendError(lang, r, "friends.requestFailed", "friends.limit.requests");
  };

  async function search() {
    setError(null);
    setResult(undefined);
    const name = q.trim().replace(/^@/, "");
    if (!name) return;
    if (name.toLowerCase() === own) return setResult({ username: name, displayName: null, relation: "friend" });
    const r = await call<{ results: Found[] }>("GET", `/api/v1/friends/search?q=${encodeURIComponent(name)}`);
    if (!r.ok) return setError(friendError(lang, r, "friends.requestFailed", "friends.limit.search"));
    setResult(r.data.results[0] ?? null);
  }
  async function lookup() {
    setError(null);
    setByCode(null);
    const r = await call<Found>("POST", "/api/v1/friends/code/lookup", { code: code.trim() });
    if (!r.ok) return setError(r.code === "own_code" ? t(lang, "friends.code.own") : r.code === "not_found" || r.code === "invalid" ? t(lang, "friends.code.invalid") : friendError(lang, r, "friends.requestFailed", "friends.limit.code"));
    setByCode(r.data);
  }
  async function add(who: Found, body: { username: string } | { code: string }) {
    setError(null);
    const r = await call<{ state: "sent" | "friends" }>("POST", "/api/v1/friends/requests", body);
    if (!r.ok) return setError(sendError(r));
    show(r.data.state === "friends" ? t(lang, "friends.nowFriends", { username: who.username }) : t(lang, "friends.sentToast"));
    if ("code" in body) setByCode(null);
    else setResult({ ...who, relation: r.data.state === "friends" ? "friend" : "sent" });
    void reload();
  }
  async function accept(who: Found) {
    const req = data.incoming.find((i) => i.username.toLowerCase() === who.username.toLowerCase());
    if (!req) return;
    const r = await call("POST", `/api/v1/friends/requests/${encodeURIComponent(req.id)}/accept`);
    show(t(lang, r.ok ? "friends.requests.accepted" : "friends.requests.failed"));
    if (r.ok) setResult({ ...who, relation: "friend" });
    void reload();
  }

  const row = (who: Found, mine: boolean, onAdd: () => void) => (
    <div className={styles.item}>
      <span className={styles.who}>{whoText(lang, who)}</span>
      {mine ? (
        <span className={styles.sub}>{t(lang, "friends.add.self")}</span>
      ) : who.relation === "friend" ? (
        <span className={styles.sub}>{t(lang, "friends.add.friends")}</span>
      ) : who.relation === "sent" ? (
        <button type="button" className={`${account.btn} ${account.secondary} ${styles.small}`} disabled>
          {t(lang, "friends.add.sent")}
        </button>
      ) : who.relation === "received" ? (
        <span className={styles.actions}>
          <span className={styles.sub}>{t(lang, "friends.add.received")}</span>
          <button type="button" className={`${account.btn} ${account.primary} ${styles.small}`} onClick={() => void accept(who)}>
            {t(lang, "friends.requests.accept")}
          </button>
        </span>
      ) : (
        <button type="button" className={`${account.btn} ${account.primary} ${styles.small}`} onClick={onAdd}>
          {t(lang, "friends.add.button")}
        </button>
      )}
      {mine ? null : (
        <div className={styles.actionRow}>
          <BlockButton
            lang={lang}
            target={{ username: who.username }}
            label={who.username}
            show={show}
            onDone={() => {
              setResult(undefined);
              setByCode(null);
              void reload();
            }}
          />
          <ReportButton lang={lang} target={{ type: "person", username: who.username }} name={who.username} />
        </div>
      )}
    </div>
  );

  return (
    <section className={account.group} aria-label={t(lang, "friends.add")}>
      <div className={`${account.card} ${account.flat}`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label className={account.label} htmlFor="friends-search">
            {t(lang, "friends.searchLabel")}
          </label>
          <div className={styles.searchRow}>
            <input
              id="friends-search"
              autoFocus
              className={account.input}
              value={q}
              maxLength={21}
              placeholder={t(lang, "friends.searchPlaceholder")}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setQ(e.target.value)}
            />
            <button type="submit" className={`${account.btn} ${account.secondary} ${styles.find}`} disabled={!q.trim()}>
              {t(lang, "friends.search")}
            </button>
          </div>
        </form>
        {result === null ? <p className={account.muted}>{t(lang, "friends.notFound")}</p> : null}
        {result ? row(result, result.username.toLowerCase() === own, () => void add(result, { username: result.username })) : null}

        {codeOpen ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lookup();
            }}
          >
            <label className={account.label} htmlFor="friends-code-entry">
              {t(lang, "friends.code.entryLabel")}
            </label>
            <div className={styles.searchRow}>
              <input
                id="friends-code-entry"
                className={account.input}
                value={code}
                maxLength={16}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setCode(e.target.value)}
              />
              <button type="submit" className={`${account.btn} ${account.secondary} ${styles.find}`} disabled={!code.trim()}>
                {t(lang, "friends.code.entrySubmit")}
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className={account.textBtn} onClick={() => setCodeOpen(true)}>
            {t(lang, "friends.code.enter")}
          </button>
        )}
        {byCode ? row(byCode, false, () => void add(byCode, { code: code.trim() })) : null}
        {error ? (
          <p className={account.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** The account's friend code and link. The code is shown once, when it is made. */
function CodeSection({ lang, show }: { lang: Lang; show: (m: string) => void }) {
  const [made, setMade] = useState<{ code: string; url: string } | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let live = true;
    void call<{ active: boolean }>("GET", "/api/v1/friends/code").then((r) => {
      if (live && r.ok) setActive(r.data.active);
    });
    return () => {
      live = false;
    };
  }, []);

  async function make() {
    setError(null);
    const r = await call<{ code: string; url: string }>("POST", "/api/v1/friends/code");
    ref.current?.close();
    if (!r.ok) return setError(t(lang, "friends.requests.failed"));
    setMade(r.data);
    setActive(true);
    if (active) show(t(lang, "friends.code.resetDone"));
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      show(t(lang, "friends.code.copied"));
    } catch {
      show(t(lang, "friends.requests.failed"));
    }
  }
  async function share(url: string) {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: t(lang, "friends.code.shareText"), url });
      } catch {
        // dismissed
      }
      return;
    }
    void copy(url);
  }

  return (
    <section className={account.group}>
      <h2 className={account.groupTitle}>{t(lang, "friends.code.title")}</h2>
      <div className={`${account.card} ${account.flat}`}>
        <p className={styles.plain}>{t(lang, "friends.code.lead")}</p>
        {made ? (
          <>
            <p className={styles.codeText}>{made.code}</p>
            <div className={account.row}>
              <button type="button" className={`${account.btn} ${account.secondary} ${styles.small}`} onClick={() => void copy(made.code)}>
                {t(lang, "friends.code.copy")}
              </button>
              <button type="button" className={`${account.btn} ${account.secondary} ${styles.small}`} onClick={() => void share(made.url)}>
                {t(lang, "friends.code.share")}
              </button>
            </div>
          </>
        ) : null}
        <button
          type="button"
          className={made || active ? account.textBtn : `${account.btn} ${account.secondary}`}
          onClick={() => (active ? ref.current?.showModal() : void make())}
        >
          {t(lang, "friends.code.reset")}
        </button>
        {error ? (
          <p className={account.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <dialog ref={ref} className={account.dialog} aria-labelledby="code-reset-title">
        <h2 id="code-reset-title" className={account.dialogTitle}>
          {t(lang, "friends.code.reset")}
        </h2>
        <p className={account.dialogText}>{t(lang, "friends.code.resetConfirm")}</p>
        <div className={account.row}>
          <button type="button" className={`${account.btn} ${account.primary}`} onClick={() => void make()}>
            {t(lang, "friends.code.resetYes")}
          </button>
          <button type="button" className={`${account.btn} ${account.secondary}`} onClick={() => ref.current?.close()}>
            {t(lang, "case.cancel")}
          </button>
        </div>
      </dialog>
    </section>
  );
}
