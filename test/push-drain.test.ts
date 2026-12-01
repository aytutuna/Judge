import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { disablePush, enablePush } from "./push-on";

/**
 * The drain against a temporary database with the real Friends code and fake
 * senders: nothing here can reach Apple or Google.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), pending: [] as Promise<void>[] }));

vi.mock("@/lib/background", () => ({
  runInBackground: (label: string, fn: () => Promise<void>) => {
    const p = fn().catch(() => {});
    if (label !== "push") m.pending.push(p);
  },
}));

vi.mock("@/lib/auth", async () => {
  const { getDb } = await import("../lib/db");
  return {
    getViewer: m.getViewer,
    isSameOrigin: () => true,
    authConfigured: () => true,
    premiumEnabled: () => true,
    resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
    hasDeadBearer: async () => false,
    derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
    getAuth: vi.fn(),
    welcomeClaim: (email: string) => `claim:${email}`,
    deleteAuthUser: async (id: string) => {
      await (await getDb()).execute({ sql: 'DELETE FROM "user" WHERE id = ?', args: [id] });
    },
  };
});
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-drain-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
await (await getDb()).execute("CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, userId TEXT, expiresAt TEXT)");
const profile = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const blockHttp = await import("../lib/blocks/http");
const { registerDevice, ensurePushTables, markSeen } = await import("../lib/push/db");
await ensurePushTables();
const { drainPush, BUDGET_MS } = await import("../lib/push/drain");
const { pushMetricLines } = await import("../lib/push/metrics");
type Sender = import("../lib/push/drain").Sender;
type SendResult = import("../lib/push/result").SendResult;

enablePush();

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

let n = 0;
let ipn = 0;
const freshIp = () => `10.8.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const DIGITS = "2346789";

function uname(prefix: string): string {
  let k = ++n;
  let tail = "";
  do {
    tail = `q${DIGITS[k % DIGITS.length]}${tail}`;
    k = Math.floor(k / DIGITS.length);
  } while (k > 0);
  return `${prefix}${tail}`;
}

const rows = async (sql: string, args: (string | number | null)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));
const outbox = (userId: string) => rows("SELECT id, kind, ref, status, reason, attempts, next_at, locked_until FROM push_outbox WHERE user_id = ? ORDER BY created_at, id", [userId]);

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(): Promise<Member> {
  const id = `acct-${++n}`;
  await run('INSERT INTO "user" (id, email, age_confirmed_at, age_dob_at) VALUES (?, ?, ?, ?)', [id, `${id}@judge.local`, NOW, NOW]);
  const name = uname("pd");
  expect((await profile.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status).toBe(200);
  return { id, name };
}

async function device(userId: string, platform: "ios" | "android" = "ios", locale = "en"): Promise<string> {
  const session = `sess-${userId}`;
  await registerDevice(userId, session, `dev-${userId}-${platform}`.slice(0, 40), { platform, token: `tok-${userId}-${platform}-`.padEnd(48, "e"), appVersion: "1", locale });
  await run("INSERT OR REPLACE INTO session (id, userId, expiresAt) VALUES (?, ?, ?)", [session, userId, ago(-1)]);
  return String((await rows("SELECT id FROM push_devices WHERE user_id = ? AND platform = ?", [userId, platform]))[0].id);
}

const requestFrom = async (to: Member) => {
  const from = await member();
  const res = await rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from.id, { username: to.name }));
  expect(res.status).toBe(200);
  while (m.pending.length) await Promise.all(m.pending.splice(0));
  return { from, id: ((await res.json()) as { id: string }).id };
};


/** A recipient with one device and `count` queued friend requests. */
async function recipient(count: number, platform: "ios" | "android" = "ios") {
  const to = await member();
  const deviceRow = await device(to.id, platform);
  const ids: string[] = [];
  const from: Member[] = [];
  for (let i = 0; i < count; i++) {
    const sent = await requestFrom(to);
    ids.push(sent.id);
    from.push(sent.from);
  }
  expect(await outbox(to.id)).toHaveLength(count);
  return { to, deviceRow, ids, from };
}

const ok: SendResult = { kind: "ok" };
function recorder(result: SendResult | ((i: number) => SendResult | Promise<SendResult>) = ok) {
  const sent: { token: string; title: string; collapseId: string; path: string }[] = [];
  const sender: Sender = async (d, msg) => {
    sent.push({ token: d.token, title: msg.title, collapseId: msg.collapseId, path: msg.path });
    return typeof result === "function" ? result(sent.length) : result;
  };
  return { sent, sender };
}

beforeEach(async () => {
  enablePush();
  await run("DELETE FROM push_outbox");
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    return id ? { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" } : null;
  });
});

describe("drain basics", () => {
  it("sends a due row in the device's language and marks it sent", async () => {
    const { to, deviceRow } = await recipient(1);
    const r = recorder({ kind: "ok", apnsHost: "sandbox" });
    const stats = await drainPush({ senders: { ios: r.sender } });
    expect(stats).toMatchObject({ claimed: 1, sent: 1 });
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ title: "push.friendRequest.title en", path: "/friends/requests" });
    expect(await outbox(to.id)).toEqual([expect.objectContaining({ status: "sent", attempts: 1, locked_until: null })]);
    const d = (await rows("SELECT apns_host, last_ok_at, failures FROM push_devices WHERE id = ?", [deviceRow]))[0];
    expect(d).toMatchObject({ apns_host: "sandbox", failures: 0 });
    expect(d.last_ok_at).toBeTruthy();
    expect((await drainPush({ senders: { ios: r.sender } })).claimed).toBe(0);
  });

  it("does nothing while push is off: nothing queued, nothing sent", async () => {
    const { to } = await recipient(1);
    const r = recorder();
    disablePush();
    expect(await drainPush({ senders: { ios: r.sender } })).toMatchObject({ claimed: 0 });
    const other = await member();
    await device(other.id);
    await requestFrom(other);
    expect(await outbox(other.id)).toEqual([]);
    expect(r.sent).toHaveLength(0);
    enablePush();
    expect((await outbox(to.id))[0].status).toBe("pending");
  });

  it("without a configured sender it claims nothing, and it leaves a platform with no sender alone", async () => {
    const ios = await recipient(1, "ios");
    const android = await recipient(1, "android");
    expect((await drainPush({ senders: {} })).claimed).toBe(0);
    const r = recorder();
    await drainPush({ senders: { ios: r.sender } });
    expect((await outbox(ios.to.id))[0].status).toBe("sent");
    expect((await outbox(android.to.id))[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("drops a row for a language with no text, an ended session and a block made after queueing", async () => {
    const noText = await recipient(1);
    await run("UPDATE push_devices SET locale = 'xx' WHERE id = ?", [noText.deviceRow]);
    const noSession = await recipient(1);
    await run("UPDATE session SET expiresAt = ? WHERE userId = ?", [ago(1), noSession.to.id]);
    const blocked = await recipient(1);
    const name = blocked.from[0].name;
    expect((await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", blocked.to.id, { username: name }))).status).toBe(200);
    const r = recorder();
    await drainPush({ senders: { ios: r.sender } });
    expect(r.sent).toHaveLength(0);
    expect((await outbox(noText.to.id))[0]).toMatchObject({ status: "dropped", reason: "no_text" });
    expect((await outbox(noSession.to.id))[0]).toMatchObject({ status: "dropped", reason: "no_session" });
    expect((await outbox(blocked.to.id))[0]).toMatchObject({ status: "dropped", reason: "stale" });
  });

  it("drops a row that expired while it waited", async () => {
    const { to } = await recipient(1);
    await run("UPDATE push_outbox SET expires_at = ? WHERE user_id = ?", [ago(1), to.id]);
    const r = recorder();
    await drainPush({ senders: { ios: r.sender } });
    expect(r.sent).toHaveLength(0);
    expect((await outbox(to.id))[0]).toMatchObject({ status: "dropped", reason: "expired" });
  });
});

describe("no double sends", () => {
  it("two drains at once send each row once", async () => {
    const { to } = await recipient(8);
    const r = recorder(async () => {
      await new Promise((res) => setTimeout(res, 15));
      return ok;
    });
    const [a, b] = await Promise.all([drainPush({ senders: { ios: r.sender } }), drainPush({ senders: { ios: r.sender } })]);
    expect(a.claimed + b.claimed).toBe(8);
    expect(r.sent).toHaveLength(8);
    expect(new Set(r.sent.map((s) => s.collapseId)).size).toBe(8);
    expect((await outbox(to.id)).every((o) => o.status === "sent" && o.attempts === 1)).toBe(true);
  });

  it("a row left 'sending' by a crash goes out again once its lock ends, with the same collapse id", async () => {
    const { to } = await recipient(1);
    const first = recorder();
    await drainPush({ senders: { ios: first.sender } });
    // The provider said 200 and the process died before "sent" was written.
    await run("UPDATE push_outbox SET status = 'sending', done_at = NULL, locked_until = ? WHERE user_id = ?", [ago(1), to.id]);
    const again = recorder();
    await drainPush({ senders: { ios: again.sender } });
    expect(again.sent).toHaveLength(1);
    expect(again.sent[0].collapseId).toBe(first.sent[0].collapseId);
    expect((await outbox(to.id))[0]).toMatchObject({ status: "sent", attempts: 2 });
    await drainPush({ senders: { ios: again.sender } });
    expect(again.sent).toHaveLength(1);
  });

  it("does not take a row another drain still holds", async () => {
    const { to } = await recipient(1);
    await run("UPDATE push_outbox SET status = 'sending', locked_until = ? WHERE user_id = ?", [ago(-1), to.id]);
    const r = recorder();
    expect((await drainPush({ senders: { ios: r.sender } })).claimed).toBe(0);
  });
});

describe("provider answers", () => {
  it("a dead token drops the row and deletes the device with its other rows", async () => {
    const { to, deviceRow } = await recipient(3);
    const r = recorder({ kind: "dead" });
    await drainPush({ senders: { ios: r.sender }, budgetMs: BUDGET_MS });
    expect(await rows("SELECT id FROM push_devices WHERE id = ?", [deviceRow])).toEqual([]);
    expect((await outbox(to.id)).every((o) => o.status === "dropped" || o.status === "sending")).toBe(true);
    expect(await rows("SELECT id FROM push_outbox WHERE user_id = ? AND status IN ('pending','sending')", [to.id])).toEqual([]);
  });

  it("a token fault fails the row and deletes the device only at the third", async () => {
    const { to, deviceRow } = await recipient(1);
    const r = recorder({ kind: "token_fault", reason: "bad_device_token" });
    await drainPush({ senders: { ios: r.sender } });
    expect((await outbox(to.id))[0]).toMatchObject({ status: "failed", reason: "bad_device_token" });
    expect(Number((await rows("SELECT failures FROM push_devices WHERE id = ?", [deviceRow]))[0].failures)).toBe(1);
    for (let i = 0; i < 2; i++) await requestFrom(to);
    await drainPush({ senders: { ios: r.sender } });
    expect(await rows("SELECT id FROM push_devices WHERE id = ?", [deviceRow])).toEqual([]);
  });

  it("a request fault is a failure and an alert, and never counts against the token", async () => {
    const { to, deviceRow } = await recipient(1);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await drainPush({ senders: { ios: recorder({ kind: "fail", reason: "invalid_argument", alert: true }).sender } });
    expect((await outbox(to.id))[0]).toMatchObject({ status: "failed", reason: "invalid_argument" });
    expect(Number((await rows("SELECT failures FROM push_devices WHERE id = ?", [deviceRow]))[0].failures)).toBe(0);
    expect(err.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringMatching(/^\[alert:push\] ios request refused/)]);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringMatching(/^\[signal:push_failed\]/)]);
    err.mockRestore();
    warn.mockRestore();
  });

  it("provider trouble retries on the 30 s, 2 min, 10 min, 1 h schedule, then fails", async () => {
    const { to } = await recipient(1);
    let at = Date.now();
    const clock = () => at;
    const r = recorder({ kind: "retry", reason: "503" });
    const waits = [30_000, 120_000, 600_000, 3_600_000];
    for (const wait of waits) {
      await drainPush({ senders: { ios: r.sender }, clock });
      const row = (await outbox(to.id))[0];
      expect(row.status).toBe("pending");
      expect(Date.parse(String(row.next_at)) - at).toBe(wait);
      expect(await drainPush({ senders: { ios: r.sender }, clock })).toMatchObject({ claimed: 0 });
      at = Date.parse(String(row.next_at));
    }
    await drainPush({ senders: { ios: r.sender }, clock });
    expect((await outbox(to.id))[0]).toMatchObject({ status: "failed", reason: "retries", attempts: 5 });
  });

  it("stops retrying once the notification would have expired", async () => {
    const { to } = await recipient(1);
    await run("UPDATE push_outbox SET expires_at = ? WHERE user_id = ?", [new Date(Date.now() + 10_000).toISOString(), to.id]);
    await drainPush({ senders: { ios: recorder({ kind: "retry", reason: "503" }).sender } });
    expect((await outbox(to.id))[0]).toMatchObject({ status: "failed", reason: "expired" });
  });

  it("an auth failure pauses the platform: rows stay pending, one alert, and they go out once it works", async () => {
    const { to } = await recipient(5);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = recorder({ kind: "auth", reason: "InvalidProviderToken" });
    const stats = await drainPush({ senders: { ios: r.sender } });
    expect(stats).toMatchObject({ claimed: 5, sent: 0, failed: 0 });
    expect(err.mock.calls.filter((c) => String(c[0]).startsWith("[alert:push]"))).toHaveLength(1);
    err.mockRestore();
    const held = await outbox(to.id);
    expect(held.every((o) => o.status === "pending" && o.attempts === 0 && Date.parse(String(o.next_at)) > Date.now())).toBe(true);
    const later = Date.now() + 3 * 60_000;
    const good = recorder();
    expect(await drainPush({ senders: { ios: good.sender }, clock: () => later })).toMatchObject({ sent: 5 });
  });
});

describe("the budget", () => {
  it("stops starting rows when the time is up and gives the rest back uncounted", async () => {
    const { to } = await recipient(12);
    let at = Date.now();
    const clock = () => at;
    const r = recorder(() => {
      at += 6000;
      return ok;
    });
    const stats = await drainPush({ senders: { ios: r.sender }, clock });
    expect(stats.sent).toBeLessThan(12);
    expect(stats.sent).toBeGreaterThan(0);
    expect(stats.returned).toBe(12 - stats.sent);
    const left = (await outbox(to.id)).filter((o) => o.status === "pending");
    expect(left).toHaveLength(12 - stats.sent);
    expect(left.every((o) => o.attempts === 0 && o.locked_until === null)).toBe(true);
    expect(await drainPush({ senders: { ios: r.sender }, clock: () => at + 1 })).toMatchObject({ claimed: left.length });
  });

  it("claims fewer rows when little time is left", async () => {
    await recipient(6);
    const r = recorder();
    expect((await drainPush({ senders: { ios: r.sender }, budgetMs: 5000 })).claimed).toBeLessThanOrEqual(4);
  });

  it("a sender that never answers is cut off and retried later", async () => {
    const { to } = await recipient(1);
    const hang: Sender = () => new Promise(() => undefined);
    const t0 = Date.now();
    const stats = await drainPush({ senders: { ios: hang }, sendTimeoutMs: 60 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(stats).toMatchObject({ retried: 1 });
    expect((await outbox(to.id))[0]).toMatchObject({ status: "pending", attempts: 1 });
  });

  it("aborts the sender it cuts off", async () => {
    await recipient(1);
    let seen: AbortSignal | undefined;
    const hang: Sender = (_d, _m, signal) => {
      seen = signal;
      return new Promise(() => undefined);
    };
    await drainPush({ senders: { ios: hang }, sendTimeoutMs: 60 });
    expect(seen?.aborted).toBe(true);
  });

  it("a sender that throws is a retry, not a crash", async () => {
    const { to } = await recipient(1);
    const boom: Sender = async () => {
      throw new Error("x");
    };
    expect(await drainPush({ senders: { ios: boom } })).toMatchObject({ retried: 1 });
    expect((await outbox(to.id))[0].status).toBe("pending");
  });
});

describe("observability", () => {
  it("counts the outbox by kind, platform and state, with nothing about people", async () => {
    const a = await recipient(2);
    const b = await recipient(1, "android");
    await drainPush({ senders: { ios: recorder().sender, android: recorder({ kind: "fail", reason: "bad" }).sender } });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lines = await pushMetricLines();
    expect(lines).toEqual([
      "# HELP judge_push_24h Push notifications queued in the last 24 hours, by their state now.",
      "# TYPE judge_push_24h gauge",
      'judge_push_24h{kind="friend_request",platform="android",status="failed"} 1',
      'judge_push_24h{kind="friend_request",platform="ios",status="sent"} 2',
    ]);
    expect(lines.join("\n")).not.toContain(a.to.id);
    expect(lines.join("\n")).not.toContain(b.to.id);
    vi.restoreAllMocks();
  });

  it("logs no token, text, account or case id on any outcome", async () => {
    const seen: string[] = [];
    for (const level of ["info", "warn", "error", "log"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void seen.push(args.map(String).join(" ")));
    const results: SendResult[] = [ok, { kind: "dead" }, { kind: "token_fault", reason: "bad_device_token" }, { kind: "retry", reason: "503" }, { kind: "auth", reason: "InvalidProviderToken" }, { kind: "fail", reason: "invalid_argument", alert: true }];
    const people: string[] = [];
    for (const r of results) {
      const { to, deviceRow } = await recipient(1);
      people.push(to.id, deviceRow);
      await drainPush({ senders: { ios: recorder(r).sender } });
    }
    vi.restoreAllMocks();
    expect(seen.length).toBeGreaterThan(5);
    const all = seen.join("\n");
    expect(all).not.toMatch(/tok-/);
    expect(all).not.toMatch(/push\.friendRequest/);
    for (const id of people) expect(all).not.toContain(id);
    expect(all).toMatch(/\[alert:push\]/);
    expect(all).toMatch(/\[signal:push_failed\]/);
  });
});

describe("the badge count", () => {
  const unseen = async (userId: string) => Number((await rows("SELECT unseen FROM push_badge WHERE user_id = ?", [userId]))[0]?.unseen ?? 0);
  const badges = () => {
    const seen: (number | undefined)[] = [];
    const sender: Sender = async (_d, msg) => {
      seen.push(msg.badge);
      return ok;
    };
    return { seen, sender };
  };

  it("counts each push that goes out and sends the count with it", async () => {
    const { to } = await recipient(3);
    const { seen, sender } = badges();
    await drainPush({ senders: { ios: sender } });
    expect([...seen].sort()).toEqual([1, 2, 3]);
    expect(await unseen(to.id)).toBe(3);
  });

  it("counts a push once however many devices it reaches", async () => {
    const to = await member();
    await device(to.id, "ios");
    await device(to.id, "android");
    await requestFrom(to);
    expect(await outbox(to.id)).toHaveLength(2);
    const { seen, sender } = badges();
    await drainPush({ senders: { ios: sender, android: sender } });
    expect(seen).toEqual([1, 1]);
    expect(await unseen(to.id)).toBe(1);
  });

  it("keeps the count in order when a second drain starts while the first is sending", async () => {
    const { to } = await recipient(1);
    const seen: (number | undefined)[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: Sender = async (_d, msg) => {
      seen.push(msg.badge);
      await gate;
      return ok;
    };
    const first = drainPush({ senders: { ios: slow } });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    await requestFrom(to);
    const quick: Sender = async (_d, msg) => {
      seen.push(msg.badge);
      return ok;
    };
    const second = drainPush({ senders: { ios: quick } });
    await new Promise((r) => setTimeout(r, 300));
    release();
    await Promise.all([first, second]);
    expect(seen).toEqual([1, 2]);
    expect(await unseen(to.id)).toBe(2);
  });

  it("is left out when the badge switch is off, and the count still goes up", async () => {
    const { to } = await recipient(1);
    await run("INSERT INTO push_settings (user_id, badge, updated_at) VALUES (?, 0, ?)", [to.id, NOW]);
    const { seen, sender } = badges();
    await drainPush({ senders: { ios: sender } });
    expect(seen).toEqual([undefined]);
    expect(await unseen(to.id)).toBe(1);
  });

  it("does not count a push that was dropped or failed", async () => {
    const dropped = await recipient(1);
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, dropped.to.id]);
    const failed = await recipient(1);
    await drainPush({ senders: { ios: recorder({ kind: "fail", reason: "invalid_argument" }).sender } });
    expect(await unseen(dropped.to.id)).toBe(0);
    expect(await unseen(failed.to.id)).toBe(0);
  });

  it("starts again from one after the app reports it was opened", async () => {
    const { to } = await recipient(1);
    await drainPush({ senders: { ios: recorder().sender } });
    expect(await unseen(to.id)).toBe(1);
    await markSeen(to.id);
    await requestFrom(to);
    const { seen, sender } = badges();
    await drainPush({ senders: { ios: sender } });
    expect(seen).toEqual([1]);
    expect(await unseen(to.id)).toBe(1);
  });
});
