import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { enablePush } from "./push-on";

/**
 * Queueing a push and re-checking it at send time, against a temporary
 * database with the real Friends and case code. Every row of the design's
 * rule table has a case here, once for the queue and once for the send check.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), track: vi.fn(), pending: [] as Promise<void>[] }));

vi.mock("@/lib/background", () => ({
  runInBackground: (_label: string, fn: () => Promise<void>) => void m.pending.push(fn().catch(() => {})),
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
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-queue-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
await (await getDb()).execute("CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, userId TEXT, expiresAt TEXT)");
const profile = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const dl = await import("../lib/friends/deliveries-http");
const blockHttp = await import("../lib/blocks/http");
const { ensureCaseTables } = await import("../lib/cases/db");
const { ensureVerdictJobTables } = await import("../lib/verdict-jobs");
const { inviteHash, inviteToken } = await import("../lib/cases/invite");
const { registerDevice, setSwitches, setPreferences } = await import("../lib/push/db");
const { queuePush, queueCaseVerdict, queueJobVerdict, queueJobFailed, queueCaseFailed, sendCheck, dropReason } = await import("../lib/push/queue");
const { sweepCases } = await import("../lib/cases/sweep");
const { caseVerdictRef, jobVerdictRef } = await import("../lib/push/payload");
const jobs = await import("../lib/verdict-jobs");
const route = await import("../lib/push/job");
const keyOf = async (jobId: string) => (await jobs.jobPrivateId(jobId))!;
const { emitFriendEvent } = await import("../lib/friends/events");
enablePush();
const { removeUserData } = await import("../lib/originals/removal");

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
const freshIp = () => `10.7.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};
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
const flush = async () => {
  while (m.pending.length) await Promise.all(m.pending.splice(0));
};
const outbox = async (userId: string, kind = "%") => {
  await flush();
  return rows("SELECT id, kind, ref, status FROM push_outbox WHERE user_id = ? AND kind LIKE ? ORDER BY created_at, id", [userId, kind]);
};

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(fields: Record<string, string> = {}): Promise<Member> {
  const id = `acct-${++n}`;
  const all: Record<string, string> = { age_confirmed_at: NOW, age_dob_at: NOW, ...fields };
  const cols = ["id", "email", ...Object.keys(all)];
  await run(`INSERT INTO "user" (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, [id, `${id}@judge.local`, ...Object.values(all)]);
  const name = uname("pq");
  expect((await profile.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }))).status).toBe(200);
  return { id, name };
}

/** A registered device with a live session; returns the device row id. */
async function device(userId: string): Promise<string> {
  const session = `sess-${userId}`;
  await registerDevice(userId, session, `dev-${userId}-0000`.slice(0, 40), { platform: "ios", token: `tok-${userId}-`.padEnd(48, "e"), appVersion: "1", locale: "en" });
  await run("INSERT OR REPLACE INTO session (id, userId, expiresAt) VALUES (?, ?, ?)", [session, userId, ago(-1)]);
  return String((await rows("SELECT id FROM push_devices WHERE user_id = ?", [userId]))[0].id);
}

const send = (from: string, body: unknown) => rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from, body));
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;

async function makeFriends(a: Member, b: Member): Promise<string> {
  const id = await idOf(await send(a.id, { username: b.name }));
  const accepted = await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, b.id), id);
  expect(accepted.status).toBe(200);
  return ((await accepted.json()) as { friend: { id: string } }).friend.id;
}

async function waitingCase(owner: string): Promise<string> {
  await ensureCaseTables();
  const id = `case-${++n}`;
  const nonce = `nonce-${n}`;
  await run(
    `INSERT INTO cases (id, owner_id, status, mode, framework, lang, invite_nonce, invite_hash, sides, expires_at, created_at, updated_at)
     VALUES (?, ?, 'awaiting_respondent', 'two_sided', '{}', 'en', ?, ?, 3, ?, ?, ?)`,
    [id, owner, nonce, inviteHash(inviteToken(id, nonce)!), ago(-7), NOW, NOW],
  );
  return id;
}

async function sendCase(owner: Member, friend: Member): Promise<{ caseId: string; deliveryId: string }> {
  const friendId = await makeFriends(owner, friend);
  const caseId = await waitingCase(owner.id);
  const res = await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, owner.id, { friend: friendId }), caseId);
  expect(res.status).toBe(200);
  return { caseId, deliveryId: await idOf(res) };
}

const side = (caseId: string, party: string) =>
  run("INSERT INTO case_sides (case_id, party, text, submitted_at) VALUES (?, ?, 'x', ?)", [caseId, party, NOW]);

/** A case where B answered and the owner has not written yet. */
async function answeredCase(owner: string, respondent: string): Promise<string> {
  const id = await waitingCase(owner);
  await run("UPDATE cases SET respondent_user_id = ? WHERE id = ?", [respondent, id]);
  await side(id, "b");
  return id;
}

beforeEach(() => {
  m.track.mockClear();
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
});

describe("friend requests", () => {
  it("a visible request queues one row per device, and again queues nothing", async () => {
    const [a, b] = [await member(), await member()];
    await device(b.id);
    const id = await idOf(await send(a.id, { username: b.name }));
    expect(await outbox(b.id)).toEqual([expect.objectContaining({ kind: "friend_request", ref: id, status: "pending" })]);
    emitFriendEvent({ event: "friend_request_received", toUserId: b.id, fromUserId: a.id, ref: id });
    expect(await outbox(b.id)).toHaveLength(1);
  });

  it("a second device gets its own row", async () => {
    const [a, b] = [await member(), await member()];
    await device(b.id);
    await registerDevice(b.id, `sess-${b.id}`, "dev-second-0001", { platform: "android", token: "second-".padEnd(48, "d"), appVersion: "1", locale: "en" });
    const id = await idOf(await send(a.id, { username: b.name }));
    expect(await outbox(b.id)).toHaveLength(2);
    expect(new Set((await outbox(b.id)).map((r) => r.ref))).toEqual(new Set([id]));
  });

  it("nothing is queued without a device", async () => {
    const [a, b] = [await member(), await member()];
    await send(a.id, { username: b.name });
    expect(await outbox(b.id)).toEqual([]);
  });

  it("a request hidden by a block never queues, whichever way the block goes", async () => {
    const [a, b] = [await member(), await member()];
    await device(b.id);
    expect((await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", b.id, { username: a.name }))).status).toBe(200);
    const hidden = await idOf(await send(a.id, { username: b.name }));
    expect(await outbox(b.id)).toEqual([]);
    // Asking the rule about the hidden row directly says stale, not allowed.
    expect(await dropReason({ kind: "friend_request", userId: b.id, ref: hidden }, new Date())).toBe("stale");
    expect(await queuePush({ kind: "friend_request", userId: b.id, ref: hidden, actorId: a.id })).toBe(0);
  });

  it("a block made after queueing, a held sender and an expired request drop at send time", async () => {
    const [a, b, c, d, e, f] = await Promise.all([member(), member(), member(), member(), member(), member()]);
    const bDevice = await device(b.id);
    await device(d.id);
    await device(f.id);
    const r1 = await idOf(await send(a.id, { username: b.name }));
    const r2 = await idOf(await send(c.id, { username: d.name }));
    const r3 = await idOf(await send(e.id, { username: f.name }));
    const row = async (user: string) => String((await outbox(user))[0].id);
    for (const u of [b, d, f]) expect((await sendCheck(await row(u.id))).ok).toBe(true);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", b.id, { username: a.name }));
    expect(await sendCheck(await row(b.id))).toEqual({ ok: false, reason: "stale" });
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, c.id]);
    expect(await sendCheck(await row(d.id))).toEqual({ ok: false, reason: "stale" });
    await run("UPDATE friend_requests SET expires_at = ? WHERE id = ?", [ago(1), r3]);
    expect(await sendCheck(await row(f.id))).toEqual({ ok: false, reason: "stale" });
    expect([r1, r2, r3, bDevice].every(Boolean)).toBe(true);
  });

  it("a declined, cancelled or accepted request is stale", async () => {
    const [a, b, c, d] = await Promise.all([member(), member(), member(), member()]);
    await device(b.id);
    await device(d.id);
    const r1 = await idOf(await send(a.id, { username: b.name }));
    const r2 = await idOf(await send(c.id, { username: d.name }));
    const first = String((await outbox(b.id))[0].id);
    const second = String((await outbox(d.id))[0].id);
    expect((await rq.requestDeclineHandler(request("POST", `/api/v1/friends/requests/${r1}/decline`, b.id), r1)).status).toBe(200);
    expect((await rq.requestDeleteHandler(request("DELETE", `/api/v1/friends/requests/${r2}`, c.id), r2)).status).toBe(200);
    expect(await sendCheck(first)).toEqual({ ok: false, reason: "stale" });
    expect(await sendCheck(second)).toEqual({ ok: false, reason: "stale" });
  });

  it("the sender is never the recipient", async () => {
    const a = await member();
    await device(a.id);
    const id = await idOf(await send((await member()).id, { username: a.name }));
    expect(await queuePush({ kind: "friend_request", userId: a.id, ref: id, actorId: a.id })).toBe(0);
  });

  it("a switch that is off queues nothing, and one turned off later drops the row", async () => {
    const [a, b, c, d] = await Promise.all([member(), member(), member(), member()]);
    await device(b.id);
    await device(d.id);
    await setSwitches(b.id, { friend_request: false });
    await send(a.id, { username: b.name });
    expect(await outbox(b.id)).toEqual([]);
    await send(c.id, { username: d.name });
    const row = String((await outbox(d.id))[0].id);
    await setSwitches(d.id, { friend_request: false });
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "switch_off" });
  });

  it("a teen gets the push and no usage event", async () => {
    const a = await member();
    const teen = await member({ age_dob: yearsAgo(15) });
    await device(teen.id);
    await send(a.id, { username: teen.name });
    expect(await outbox(teen.id)).toHaveLength(1);
    expect(m.track).not.toHaveBeenCalled();
    const adult = await member();
    await send(a.id, { username: adult.name });
    await flush();
    expect(m.track).toHaveBeenCalledTimes(1);
  });

  it("a held recipient gets nothing, and a recipient who became held drops", async () => {
    const [a, b, c] = await Promise.all([member(), member(), member()]);
    await device(b.id);
    await device(c.id);
    await send(a.id, { username: b.name });
    const row = String((await outbox(b.id))[0].id);
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, b.id]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "held" });
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, c.id]);
    await send(a.id, { username: c.name });
    expect(await outbox(c.id)).toEqual([]);
  });

  it("a recipient without a date of birth gets no friend push", async () => {
    const a = await member();
    const b = await member();
    await device(b.id);
    const id = await idOf(await send(a.id, { username: b.name }));
    await run('UPDATE "user" SET age_dob_at = NULL, age_confirmed_at = ? WHERE id = ?', [NOW, b.id]);
    expect(await dropReason({ kind: "friend_request", userId: b.id, ref: id }, new Date())).toBe("held");
  });

  it("a deleted account gets nothing", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(b.id);
    const id = await idOf(await send(a.id, { username: b.name }));
    const row = String((await outbox(b.id))[0].id);
    await removeUserData(b.id);
    await run('DELETE FROM "user" WHERE id = ?', [b.id]);
    expect(await outbox(b.id)).toEqual([]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "no_device" });
    expect(await queuePush({ kind: "friend_request", userId: b.id, ref: id })).toBe(0);
  });
});

describe("friend request accepted", () => {
  async function accepted() {
    const [a, b] = [await member(), await member()];
    await device(a.id);
    await device(b.id);
    const id = await idOf(await send(a.id, { username: b.name }));
    const res = await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, b.id), id);
    expect(res.status).toBe(200);
    const friendship = ((await res.json()) as { friend: { id: string } }).friend.id;
    const row = String((await outbox(a.id, "accepted"))[0].id);
    return { a, b, friendship, row };
  }

  it("tells the requester once, never the person who accepted", async () => {
    const { a, b, friendship, row } = await accepted();
    expect(await outbox(a.id, "accepted")).toEqual([expect.objectContaining({ kind: "accepted", ref: friendship, status: "pending" })]);
    expect(await outbox(b.id, "accepted")).toEqual([]);
    expect(await queuePush({ kind: "accepted", userId: a.id, ref: friendship, actorId: b.id })).toBe(0);
    expect((await sendCheck(row)).ok).toBe(true);
  });

  it("tells the first requester when their own request is met by one back", async () => {
    const [a, b] = [await member(), await member()];
    await device(a.id);
    await send(a.id, { username: b.name });
    const back = await send(b.id, { username: a.name });
    expect(((await back.json()) as { state: string }).state).toBe("friends");
    expect(await outbox(a.id, "accepted")).toHaveLength(1);
    expect(await outbox(b.id, "accepted")).toEqual([]);
  });

  it("drops at send time when they are no longer friends, or one blocked the other", async () => {
    const one = await accepted();
    await run("DELETE FROM friendships WHERE id = ?", [one.friendship]);
    expect(await sendCheck(one.row)).toEqual({ ok: false, reason: "stale" });
    const two = await accepted();
    await run("INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'case', ?)", [`blk-${++n}`, two.a.id, two.b.id, NOW]);
    expect(await sendCheck(two.row)).toEqual({ ok: false, reason: "blocked" });
    const three = await accepted();
    await run("INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, 'case', ?)", [`blk-${++n}`, three.b.id, three.a.id, NOW]);
    expect(await sendCheck(three.row)).toEqual({ ok: false, reason: "blocked" });
  });

  it("drops when the other account is gone or held, and when the switch is off", async () => {
    const one = await accepted();
    await run('UPDATE "user" SET age_blocked_at = ? WHERE id = ?', [NOW, one.b.id]);
    expect(await sendCheck(one.row)).toEqual({ ok: false, reason: "stale" });
    const two = await accepted();
    await run('DELETE FROM "user" WHERE id = ?', [two.b.id]);
    expect(await sendCheck(two.row)).toEqual({ ok: false, reason: "stale" });
    const three = await accepted();
    expect((await sendCheck(three.row)).ok).toBe(true);
    await setPreferences(three.a.id, { events: { accepted: { push: false } } });
    expect(await sendCheck(three.row)).toEqual({ ok: false, reason: "switch_off" });
    expect(await queuePush({ kind: "accepted", userId: three.a.id, ref: three.friendship, actorId: three.b.id })).toBe(0);
  });

  it("an email switch does not stop the push, and a teen gets it too", async () => {
    const { a, row } = await accepted();
    await setPreferences(a.id, { events: { accepted: { email: false } } });
    expect((await sendCheck(row)).ok).toBe(true);
    const teen = await member({ age_dob: yearsAgo(15) });
    await device(teen.id);
    const other = await member();
    const id = await idOf(await send(teen.id, { username: other.name }));
    await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, other.id), id);
    expect(await outbox(teen.id, "accepted")).toHaveLength(1);
  });
});

describe("judging failed or could not judge", () => {
  const newJob = async (owner: string | null, status = "failed") => {
    await ensureVerdictJobTables();
    const id = `job-${++n}`;
    await run("INSERT INTO verdict_jobs (id, kind, status, owner_user_id, created_at, updated_at) VALUES (?, 'premium', ?, ?, ?, ?)", [id, status, owner, NOW, NOW]);
    return id;
  };

  it("failing a one-sided job tells its owner once, under the private id, and nobody else", async () => {
    const [a, x] = await Promise.all([member(), member()]);
    await device(a.id);
    await device(x.id);
    await ensureVerdictJobTables();
    const id = `job-${++n}`;
    await jobs.createVerdictJob({ id, kind: "premium", ownerUserId: a.id });
    expect(await jobs.failVerdictJob(id, "unavailable", null)).toBe(true);
    const key = await keyOf(id);
    expect(await outbox(a.id, "failed")).toEqual([expect.objectContaining({ kind: "failed", ref: jobVerdictRef(key), status: "pending" })]);
    expect(await outbox(x.id)).toEqual([]);
    expect(await jobs.failVerdictJob(id, "unavailable", null)).toBe(false);
    expect(await outbox(a.id, "failed")).toHaveLength(1);
    expect(JSON.stringify(await rows("SELECT * FROM push_outbox"))).not.toContain(id);
  });

  it("the stale-job sweep tells the owner too, and a job with no owner tells nobody", async () => {
    const a = await member();
    await device(a.id);
    const stale = await newJob(a.id, "judging");
    const anon = await newJob(null, "judging");
    await run("UPDATE verdict_jobs SET created_at = ? WHERE id IN (?, ?)", [ago(1), stale, anon]);
    await jobs.sweepVerdictJobs();
    expect(await outbox(a.id, "failed")).toHaveLength(1);
  });

  it("a one-sided job is for its owner while failed or after a can't-judge verdict, not while judging", async () => {
    const [a, x] = await Promise.all([member(), member()]);
    await device(a.id);
    const failed = await keyOf(await newJob(a.id, "failed"));
    const ready = await keyOf(await newJob(a.id, "ready"));
    const judging = await keyOf(await newJob(a.id, "judging"));
    const now = new Date();
    expect(await dropReason({ kind: "failed", userId: a.id, ref: jobVerdictRef(failed) }, now)).toBeNull();
    expect(await dropReason({ kind: "failed", userId: a.id, ref: jobVerdictRef(ready) }, now)).toBeNull();
    expect(await dropReason({ kind: "failed", userId: a.id, ref: jobVerdictRef(judging) }, now)).toBe("stale");
    expect(await dropReason({ kind: "failed", userId: x.id, ref: jobVerdictRef(failed) }, now)).toBe("not_party");
    expect(await queueJobFailed(await newJob(a.id, "ready"))).toBe(1);
    expect(await queueJobFailed(await newJob(null, "failed"))).toBe(0);
    expect(await queueJobFailed("no-such-job")).toBe(0);
  });

  it("a case goes to the one whose credit came back, once per run, and not to the other sides", async () => {
    const [a, b, x] = await Promise.all([member(), member(), member()]);
    for (const u of [a, b, x]) await device(u.id);
    const id = await answeredCase(a.id, b.id);
    await run("UPDATE cases SET status = 'failed', judging_token = 'run-1' WHERE id = ?", [id]);
    expect(await queueCaseFailed(id, a.id, "run-1")).toBe(1);
    expect(await queueCaseFailed(id, a.id, "run-1")).toBe(0);
    await run("UPDATE cases SET judging_token = 'run-2' WHERE id = ?", [id]);
    expect(await queueCaseFailed(id, a.id, "run-2")).toBe(1);
    expect(await outbox(b.id)).toEqual([]);
    expect(await queueCaseFailed(id, x.id, "run-2")).toBe(0);
    expect(await dropReason({ kind: "failed", userId: x.id, ref: caseVerdictRef(id, "run-2") }, new Date())).toBe("not_party");
    await run("UPDATE cases SET removed_at = ? WHERE id = ?", [NOW, id]);
    expect(await dropReason({ kind: "failed", userId: a.id, ref: caseVerdictRef(id, "run-2") }, new Date())).toBe("removed");
  });

  it("is dropped at send time once a later run has taken over, or an appeal attempt is no longer the failed one", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    const id = await answeredCase(a.id, b.id);
    const ref = (run: string) => ({ kind: "failed" as const, userId: a.id, ref: caseVerdictRef(id, run) });
    await run("UPDATE cases SET status = 'failed', judging_token = 'run-1' WHERE id = ?", [id]);
    expect(await dropReason(ref("run-1"), new Date())).toBeNull();
    await run("UPDATE cases SET status = 'judging', judging_token = 'run-2' WHERE id = ?", [id]);
    expect(await dropReason(ref("run-1"), new Date())).toBe("stale");
    await run("UPDATE cases SET status = 'judged' WHERE id = ?", [id]);
    expect(await dropReason(ref("run-1"), new Date())).toBe("stale");
    await run(
      `INSERT INTO case_appeals (id, case_id, party, user_id, text, status, reservation_id, attempt_token, base_seq, created_at, updated_at)
       VALUES ('ap-f${n}', ?, 'a', ?, 'x', 'failed', 'res-a', 'att-1', 1, ?, ?)`,
      [id, a.id, NOW, NOW],
    );
    expect(await dropReason(ref(`ap-f${n}:att-1`), new Date())).toBeNull();
    await run("UPDATE case_appeals SET status = 'judged' WHERE id = ?", [`ap-f${n}`]);
    expect(await dropReason(ref(`ap-f${n}:att-1`), new Date())).toBe("stale");
  });

  it("the case sweep tells the owner of a stale run and the person whose appeal went stale", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(a.id);
    await device(b.id);
    const id = await answeredCase(a.id, b.id);
    await run("UPDATE cases SET status = 'judging', judging_token = 'tok-1', judging_started_at = ?, reservation_id = 'res-a' WHERE id = ?", [ago(1), id]);
    const other = await answeredCase(a.id, b.id);
    await run("UPDATE cases SET status = 'judged' WHERE id = ?", [other]);
    await run(
      `INSERT INTO case_appeals (id, case_id, party, user_id, text, status, reservation_id, attempt_token, base_seq, created_at, updated_at)
       VALUES ('ap-${n}', ?, 'b', ?, 'x', 'judging', 'res-b', 'att-1', 1, ?, ?)`,
      [other, b.id, ago(1), ago(1)],
    );
    await sweepCases();
    expect(await outbox(a.id, "failed")).toEqual([expect.objectContaining({ ref: caseVerdictRef(id, "tok-1") })]);
    expect(await outbox(b.id, "failed")).toEqual([expect.objectContaining({ ref: caseVerdictRef(other, `ap-${n}:att-1`) })]);
  });
});

describe("send-time device checks", () => {
  async function queued() {
    const [a, b] = await Promise.all([member(), member()]);
    const deviceRow = await device(b.id);
    await send(a.id, { username: b.name });
    return { a, b, deviceRow, row: String((await outbox(b.id))[0].id) };
  }

  it("sends to a device with a live session", async () => {
    const { b, row } = await queued();
    const res = await sendCheck(row);
    expect(res).toMatchObject({ ok: true, row: { kind: "friend_request", userId: b.id, device: { platform: "ios" } } });
  });

  it("drops a row whose session ended or never existed", async () => {
    const { b, row } = await queued();
    await run("UPDATE session SET expiresAt = ? WHERE userId = ?", [ago(1), b.id]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "no_session" });
    await run("DELETE FROM session WHERE userId = ?", [b.id]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "no_session" });
  });

  it("drops a row once its time has run out", async () => {
    const { row } = await queued();
    await run("UPDATE push_outbox SET expires_at = ? WHERE id = ?", [ago(1), row]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "expired" });
  });

  it("drops a row whose device belongs to another account", async () => {
    const { deviceRow, row } = await queued();
    const other = await member();
    await run("UPDATE push_devices SET user_id = ? WHERE id = ?", [other.id, deviceRow]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "no_device" });
  });

  it("a token that moved to another account never delivers the old account's rows", async () => {
    const { b, row } = await queued();
    const next = await member();
    await run("INSERT OR REPLACE INTO session (id, userId, expiresAt) VALUES (?, ?, ?)", [`sess-${next.id}`, next.id, ago(-1)]);
    await registerDevice(next.id, `sess-${next.id}`, "dev-moved-0001", { platform: "ios", token: `tok-${b.id}-`.padEnd(48, "e"), appVersion: "1", locale: "en" });
    expect(await outbox(b.id)).toEqual([]);
    expect(await sendCheck(row)).toEqual({ ok: false, reason: "no_device" });
  });
});

describe("a case sent by a friend", () => {
  it("queues for a visible delivery and drops when it is hidden, declined, withdrawn or the case closes", async () => {
    const [a, b, c, d, e, f, g, h] = await Promise.all([member(), member(), member(), member(), member(), member(), member(), member()]);
    for (const u of [b, d, f, h]) await device(u.id);
    const one = await sendCase(a, b);
    const two = await sendCase(c, d);
    const three = await sendCase(e, f);
    const four = await sendCase(g, h);
    const row = async (u: Member) => String((await outbox(u.id, "friend_case"))[0].id);
    for (const u of [b, d, f, h]) {
      expect(await outbox(u.id, "friend_case")).toEqual([expect.objectContaining({ kind: "friend_case" })]);
      expect((await sendCheck(await row(u))).ok).toBe(true);
    }
    expect((await dl.caseDeclineHandler(request("POST", `/api/v1/friends/cases/${one.deliveryId}/decline`, b.id), one.deliveryId)).status).toBe(200);
    expect((await dl.sendDeleteHandler(request("DELETE", `/api/v1/friends/cases/${two.caseId}/send/${two.deliveryId}`, c.id), two.caseId, two.deliveryId)).status).toBe(200);
    await run("UPDATE cases SET status = 'expired' WHERE id = ?", [three.caseId]);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", h.id, { username: g.name }));
    for (const u of [b, d, f, h]) expect(await sendCheck(await row(u))).toEqual({ ok: false, reason: "stale" });
    expect(four.deliveryId).toBeTruthy();
  });

  it("a delivery to someone who blocked the sender is hidden and never queued", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(b.id);
    const friendId = await makeFriends(a, b);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", b.id, { username: a.name }));
    const caseId = await waitingCase(a.id);
    // The block removed the friendship; the send answers like any other and stores nothing visible.
    await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, a.id, { friend: friendId }), caseId);
    expect(await outbox(b.id, "friend_case")).toEqual([]);
  });

  it("a delivery over the inbox cap is hidden and never queued", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(b.id);
    const friendId = await makeFriends(a, b);
    for (let i = 0; i < 30; i++) {
      const filler = await waitingCase(`other-${++n}`);
      await run("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?)", [`fill-${n}`, filler, `other-${n}`, b.id, NOW]);
    }
    const caseId = await waitingCase(a.id);
    const res = await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, a.id, { friend: friendId }), caseId);
    expect(res.status).toBe(200);
    expect(await outbox(b.id, "friend_case")).toEqual([]);
  });
});

describe("the other side answered", () => {
  it("queues for the owner only, once", async () => {
    const [owner, other] = await Promise.all([member(), member()]);
    await device(owner.id);
    await device(other.id);
    const id = await answeredCase(owner.id, other.id);
    expect(await queuePush({ kind: "answered", userId: owner.id, ref: id, actorId: other.id })).toBe(1);
    expect(await queuePush({ kind: "answered", userId: owner.id, ref: id, actorId: other.id })).toBe(0);
    expect(await queuePush({ kind: "answered", userId: other.id, ref: id, actorId: other.id })).toBe(0);
    expect(await outbox(other.id)).toEqual([]);
    expect((await sendCheck(String((await outbox(owner.id))[0].id))).ok).toBe(true);
  });

  it("is dropped when the pair is blocked, before or after queueing", async () => {
    const [o1, r1, o2, r2] = await Promise.all([member(), member(), member(), member()]);
    await device(o1.id);
    await device(o2.id);
    const c1 = await answeredCase(o1.id, r1.id);
    const c2 = await answeredCase(o2.id, r2.id);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", o1.id, { username: r1.name }));
    expect(await queuePush({ kind: "answered", userId: o1.id, ref: c1, actorId: r1.id })).toBe(0);
    expect(await queuePush({ kind: "answered", userId: o2.id, ref: c2, actorId: r2.id })).toBe(1);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", r2.id, { username: o2.name }));
    expect(await sendCheck(String((await outbox(o2.id))[0].id))).toEqual({ ok: false, reason: "blocked" });
  });

  it("a block of the actor made after queueing drops the row even when another side is not blocked", async () => {
    const [o, x, y] = await Promise.all([member(), member(), member()]);
    await device(o.id);
    const id = await answeredCase(o.id, x.id);
    await run("INSERT INTO case_invites (case_id, party, invite_nonce, invite_hash, user_id, created_at, updated_at) VALUES (?, 'c', 'n', ?, ?, ?, ?)", [id, `h-${id}`, y.id, NOW, NOW]);
    expect(await queuePush({ kind: "answered", userId: o.id, ref: id, actorId: x.id })).toBe(1);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", o.id, { username: x.name }));
    expect(await sendCheck(String((await outbox(o.id))[0].id))).toEqual({ ok: false, reason: "blocked" });
  });

  it("is dropped once the case expired, before the sweep marks it", async () => {
    const [o, r] = await Promise.all([member(), member()]);
    await device(o.id);
    const id = await answeredCase(o.id, r.id);
    expect(await queuePush({ kind: "answered", userId: o.id, ref: id, actorId: r.id })).toBe(1);
    await run("UPDATE cases SET expires_at = ? WHERE id = ?", [ago(1), id]);
    expect(await sendCheck(String((await outbox(o.id))[0].id))).toEqual({ ok: false, reason: "stale" });
  });

  it("is dropped once the owner wrote, the case was removed or the recipient is not the owner", async () => {
    const [o, r, x] = await Promise.all([member(), member(), member()]);
    await device(o.id);
    const wrote = await answeredCase(o.id, r.id);
    const gone = await answeredCase(o.id, r.id);
    const t = (ref: string, userId = o.id) => dropReason({ kind: "answered", userId, ref, actorId: r.id }, new Date());
    expect(await t(wrote)).toBeNull();
    await side(wrote, "a");
    expect(await t(wrote)).toBe("stale");
    await run("UPDATE cases SET removed_at = ? WHERE id = ?", [NOW, gone]);
    expect(await t(gone)).toBe("removed");
    expect(await t(await answeredCase(o.id, r.id), x.id)).toBe("not_party");
    expect(await t("no-such-case")).toBe("removed");
  });
});

describe("verdict ready", () => {
  async function judged(owner: string, respondent: string, third?: string): Promise<string> {
    const id = await answeredCase(owner, respondent);
    if (third) {
      await run("INSERT INTO case_invites (case_id, party, invite_nonce, invite_hash, user_id, created_at, updated_at) VALUES (?, 'c', ?, ?, ?, ?, ?)", [id, `n${n}`, `h${n}-${id}`, third, NOW, NOW]);
    }
    await side(id, "a");
    await run("UPDATE cases SET status = 'judged' WHERE id = ?", [id]);
    return id;
  }

  it("goes to every account holding a side, once per round", async () => {
    const [a, b, c, x] = await Promise.all([member(), member(), member(), member()]);
    for (const u of [a, b, c, x]) await device(u.id);
    const id = await judged(a.id, b.id, c.id);
    expect(await queueCaseVerdict(id, "r1")).toBe(3);
    expect(await queueCaseVerdict(id, "r1")).toBe(0);
    expect(await queueCaseVerdict(id, "r2")).toBe(3);
    expect(await outbox(x.id)).toEqual([]);
    expect((await outbox(b.id)).map((r) => r.ref)).toEqual([caseVerdictRef(id, "r1"), caseVerdictRef(id, "r2")]);
  });

  it("is not for a stranger, a party who removed their side, or a removed case", async () => {
    const [a, b, x] = await Promise.all([member(), member(), member()]);
    for (const u of [a, b, x]) await device(u.id);
    const id = await judged(a.id, b.id);
    const ref = caseVerdictRef(id, "r1");
    expect(await dropReason({ kind: "verdict", userId: x.id, ref }, new Date())).toBe("not_party");
    await run("UPDATE cases SET removed_b_at = ? WHERE id = ?", [NOW, id]);
    expect(await dropReason({ kind: "verdict", userId: b.id, ref }, new Date())).toBe("not_party");
    expect(await dropReason({ kind: "verdict", userId: a.id, ref }, new Date())).toBeNull();
    await run("UPDATE cases SET removed_at = ? WHERE id = ?", [NOW, id]);
    expect(await dropReason({ kind: "verdict", userId: a.id, ref }, new Date())).toBe("removed");
  });

  it("a case judged on the owner's side alone still tells the owner, and only the owner", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(a.id);
    await device(b.id);
    const id = await judged(a.id, b.id);
    await run("UPDATE cases SET mode = 'one_sided', sides = 2 WHERE id = ?", [id]);
    expect(await queueCaseVerdict(id, "r1")).toBe(1);
    expect(await outbox(a.id, "verdict")).toHaveLength(1);
    expect(await outbox(b.id, "verdict")).toEqual([]);
    expect(await dropReason({ kind: "verdict", userId: b.id, ref: caseVerdictRef(id, "r1") }, new Date())).toBe("not_party");
  });

  it("is not stopped by a block: a verdict is the account's own result", async () => {
    const [a, b] = await Promise.all([member(), member()]);
    await device(a.id);
    await device(b.id);
    const id = await judged(a.id, b.id);
    await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", a.id, { username: b.name }));
    expect(await queueCaseVerdict(id, "r1")).toBe(2);
  });

  it("the person who started the judging still gets it", async () => {
    const a = await member();
    await device(a.id);
    const id = await judged(a.id, (await member()).id);
    expect(await queuePush({ kind: "verdict", userId: a.id, ref: caseVerdictRef(id, "r1"), actorId: a.id })).toBe(1);
  });

  it("a one-sided verdict goes to its owner once the job is ready", async () => {
    await ensureVerdictJobTables();
    const [a, x] = await Promise.all([member(), member()]);
    await device(a.id);
    const job = (status: string) => {
      const id = `job-${++n}`;
      return run("INSERT INTO verdict_jobs (id, kind, status, owner_user_id, created_at, updated_at) VALUES (?, 'premium', ?, ?, ?, ?)", [id, status, a.id, NOW, NOW]).then(() => id);
    };
    const ready = await keyOf(await job("ready"));
    const judging = await keyOf(await job("judging"));
    expect(await queuePush({ kind: "verdict", userId: x.id, ref: jobVerdictRef(ready) })).toBe(0);
    expect(await dropReason({ kind: "verdict", userId: x.id, ref: jobVerdictRef(ready) }, new Date())).toBe("not_party");
    expect(await dropReason({ kind: "verdict", userId: a.id, ref: jobVerdictRef(judging) }, new Date())).toBe("stale");
    expect(await queuePush({ kind: "verdict", userId: a.id, ref: jobVerdictRef(ready) })).toBe(1);
    expect(await queuePush({ kind: "verdict", userId: a.id, ref: "garbage" })).toBe(0);
  });
});

describe("a one-sided verdict's private id", () => {
  const open = (key: string, user?: string) =>
    route.jobOpenHandler(
      new Request(`http://localhost:3700/api/v1/me/jobs/${key}`, { headers: { "x-forwarded-for": freshIp(), ...(user ? { "x-test-user": user } : {}) } }),
      key,
    );

  async function newJob(owner: string): Promise<string> {
    const id = `vid-${++n}`;
    await jobs.createVerdictJob({ id, kind: "premium", ownerUserId: owner });
    return id;
  }

  it("is random, made with the job and never the verdict id", async () => {
    const a = await member();
    const [one, two] = [await newJob(a.id), await newJob(a.id)];
    const [k1, k2] = [await jobs.jobPrivateId(one), await jobs.jobPrivateId(two)];
    expect(k1).toMatch(/^[0-9a-f]{32}$/);
    expect(k2).toMatch(/^[0-9a-f]{32}$/);
    expect(k1).not.toBe(k2);
    for (const [id, key] of [[one, k1], [two, k2]] as const) {
      expect(key).not.toBe(id);
      expect(key).not.toContain(id);
    }
    expect(await jobs.jobPrivateId("no-such-job")).toBeNull();
  });

  it("is filled in for jobs that were made without one, at start and on first use", async () => {
    const a = await member();
    await ensureVerdictJobTables();
    const old = `old-${++n}`;
    await run("INSERT INTO verdict_jobs (id, kind, status, owner_user_id, created_at, updated_at) VALUES (?, 'premium', 'ready', ?, ?, ?)", [old, a.id, NOW, NOW]);
    expect((await rows("SELECT private_id FROM verdict_jobs WHERE id = ?", [old]))[0].private_id).toBeNull();
    const key = await jobs.jobPrivateId(old);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await jobs.jobPrivateId(old)).toBe(key);

    // A table from before the column: the next ensure adds it and fills it in.
    const db = await getDb();
    const legacy = `legacy-${++n}`;
    await db.execute("DROP INDEX verdict_jobs_private");
    await db.execute("ALTER TABLE verdict_jobs DROP COLUMN private_id");
    await run("INSERT INTO verdict_jobs (id, kind, status, owner_user_id, created_at, updated_at) VALUES (?, 'free', 'ready', ?, ?, ?)", [legacy, a.id, NOW, NOW]);
    (globalThis as unknown as { __verdictJobsReady?: unknown }).__verdictJobsReady = undefined;
    await ensureVerdictJobTables();
    const filled = await rows("SELECT id, private_id FROM verdict_jobs WHERE id IN (?, ?)", [old, legacy]);
    expect(filled).toHaveLength(2);
    for (const r of filled) expect(String(r.private_id)).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(filled.map((r) => r.private_id)).size).toBe(2);
  });

  it("answers the owner with the verdict id", async () => {
    const a = await member();
    const id = await newJob(a.id);
    const key = (await jobs.jobPrivateId(id))!;
    const res = await open(key, a.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ verdictId: id, status: "judging" });
  });

  it("gives a stranger, a signed-out caller and an unknown id the same answer", async () => {
    const [a, x] = await Promise.all([member(), member()]);
    const key = (await jobs.jobPrivateId(await newJob(a.id)))!;
    const answers = await Promise.all([open(key, x.id), open(key), open("0".repeat(32), a.id), open("nonsense", a.id), open(key.toUpperCase(), a.id)]);
    const bodies = await Promise.all(answers.map(async (r) => [r.status, await r.text()]));
    for (const b of bodies) expect(b).toEqual(bodies[0]);
    expect(bodies[0][0]).toBe(404);
    expect(JSON.parse(bodies[0][1] as string).code).toBe("not_found");
  });

  it("stops answering once the account is removed", async () => {
    const a = await member();
    const key = (await jobs.jobPrivateId(await newJob(a.id)))!;
    await removeUserData(a.id);
    expect((await open(key, a.id)).status).toBe(404);
    expect((await rows("SELECT private_id FROM verdict_jobs WHERE private_id = ?", [key]))).toEqual([]);
  });

  it("stays empty for a removed account's jobs after a restart", async () => {
    const a = await member();
    const id = await newJob(a.id);
    await removeUserData(a.id);
    (globalThis as unknown as { __verdictJobsReady?: unknown }).__verdictJobsReady = undefined;
    await ensureVerdictJobTables();
    expect((await rows("SELECT private_id FROM verdict_jobs WHERE id = ?", [id]))[0].private_id).toBeNull();
  });

  it("queues the push under the private id and nothing in the outbox holds the verdict id", async () => {
    const a = await member();
    await device(a.id);
    const id = await newJob(a.id);
    await run("UPDATE verdict_jobs SET status = 'ready' WHERE id = ?", [id]);
    expect(await queueJobVerdict(id, a.id)).toBe(1);
    const key = await jobs.jobPrivateId(id);
    const [row] = await outbox(a.id, "verdict");
    expect(row.ref).toBe(`j:${key}`);
    expect(JSON.stringify(row)).not.toContain(id);
  });
});
