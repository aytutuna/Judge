import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn(), track: vi.fn() }));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  premiumEnabled: () => true,
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-deliveries-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const dl = await import("../lib/friends/deliveries-http");
const casesHttp = await import("../lib/cases/http");
const { ensureCaseTables } = await import("../lib/cases/db");
const { inviteHash, inviteToken } = await import("../lib/cases/invite");
const { friendsExport } = await import("../lib/friends/export");
const { addFriendBlock, ensureBlockTables } = await import("../lib/blocks/db");
const { pruneDeliveries } = await import("../lib/friends/deliveries");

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
const DIGITS = "2346789";

const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString().slice(0, 10);
};

/** A fresh name: digits the lookalike key keeps, each after a q, so no two names collapse into one key. */
function uname(prefix: string): string {
  let k = ++n;
  let tail = "";
  do {
    tail = `q${DIGITS[k % DIGITS.length]}${tail}`;
    k = Math.floor(k / DIGITS.length);
  } while (k > 0);
  return `${prefix}${tail}`;
}

const rows = async (sql: string, args: (string | number)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));

async function account(fields: Record<string, string> = {}): Promise<string> {
  const id = `acct-${++n}`;
  const all = { id, age_confirmed_at: NOW, age_dob_at: NOW, ...fields };
  await run(`INSERT INTO "user" (${Object.keys(all).join(", ")}) VALUES (${Object.keys(all).map(() => "?").join(", ")})`, Object.values(all));
  return id;
}

function request(method: string, url: string, user: string, body?: unknown, ip = freshIp()): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip, "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };

async function member(prefix = "mem", fields?: Record<string, string>): Promise<Member> {
  const id = await account(fields);
  const name = uname(prefix);
  const res = await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, { username: name }));
  expect(res.status, name).toBe(200);
  return { id, name };
}

/** A friendship made directly, as if it had come before whatever hides the friend. */
async function befriend(a: Member, b: Member): Promise<string> {
  const id = `fr-${++n}`;
  const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  await run("INSERT INTO friendships (id, user_lo, user_hi, created_at) VALUES (?, ?, ?, ?)", [id, lo, hi, NOW]);
  return id;
}

type Waiting = { id: string; token: string };
type CaseOpts = { sides?: number; status?: string; expires?: string; removedAt?: string; judgedAt?: string };

async function waitingCase(owner: Member, opts: CaseOpts = {}): Promise<Waiting> {
  await ensureCaseTables();
  const id = `case-${++n}`;
  const nonce = `nonce-${n}`;
  const token = inviteToken(id, nonce)!;
  const at = new Date().toISOString();
  await run(
    `INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, sides, expires_at, removed_at, judged_at, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'en', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, owner.id, opts.status ?? "awaiting_respondent", nonce, inviteHash(token), opts.sides ?? 2, opts.expires ?? new Date(Date.now() + 7 * DAY).toISOString(), opts.removedAt ?? null, opts.judgedAt ?? null, at, at],
  );
  return { id, token };
}

const send = (owner: string, caseId: string, friend: string) =>
  dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${caseId}/send`, owner, { friend }), caseId);
type Sent = { id: string; friend: string; state: string };
const sentList = async (owner: string, caseId: string) =>
  ((await (await dl.sentGetHandler(request("GET", `/api/v1/friends/cases/${caseId}/send`, owner), caseId)).json()) as { sent: Sent[] }).sent;
const withdraw = (owner: string, caseId: string, id: string) =>
  dl.sendDeleteHandler(request("DELETE", `/api/v1/friends/cases/${caseId}/send/${id}`, owner), caseId, id);
type Received = { id: string; from: string; sides: number; expiresAt: string; createdAt: string };
const received = async (user: string) => ((await (await dl.casesGetHandler(request("GET", "/api/v1/friends/cases", user))).json()) as { cases: Received[] }).cases;
const open = (user: string, id: string) => dl.caseOpenHandler(request("POST", `/api/v1/friends/cases/${id}/open`, user), id);
const decline = (user: string, id: string) => dl.caseDeclineHandler(request("POST", `/api/v1/friends/cases/${id}/decline`, user), id);
const respondOpen = (user: string, token: string) => casesHttp.respondOpenHandler(request("POST", `/api/v1/respond/${token}/open`, user), token);
const errorCode = async (res: Response) => ((await res.json()) as { code: string }).code;
const sentId = async (res: Response) => ((await res.json()) as { id: string }).id;

const hold = {
  blocked: { age_blocked_at: NOW, age_block_final: "1" },
  region: { age_dob: yearsAgo(16), age_country: "BR" },
  parent: { age_dob: yearsAgo(13), age_quebec: "1" },
} as const;

async function setUser(id: string, fields: Record<string, string>) {
  for (const [k, v] of Object.entries(fields)) await run(`UPDATE "user" SET ${k} = ? WHERE id = ?`, [v, id]);
}

async function caseSideBlock(blocker: string, blocked: string) {
  await ensureBlockTables();
  await run("INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES (?, ?, ?, ?, ?)", [`blk-${++n}`, blocker, blocked, `side:case-x:${n}`, NOW]);
}

beforeEach(() => {
  m.track.mockClear();
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("sending", () => {
  it("sends a waiting case to a friend and lists it on both sides without the case text", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 3 });
    const res = await send(a.id, c.id, friend);
    expect(res.status).toBe(200);
    const id = await sentId(res);
    expect(await sentList(a.id, c.id)).toEqual([{ id, friend: b.name, friendDisplayName: null, state: "sent" }]);
    const got = await received(b.id);
    expect(got).toEqual([{ id, from: a.name, fromDisplayName: null, sides: 3, expiresAt: expect.any(String), createdAt: expect.any(String) }]);
    expect(JSON.stringify(got)).not.toContain(c.id);
    expect(m.track).toHaveBeenCalledWith("case_from_friend", { userId: null });
    expect(m.track).toHaveBeenCalledTimes(1);
    const home = (await (await http.friendsGetHandler(request("GET", "/api/v1/friends", b.id))).json()) as { counts: { casesWaiting: number } };
    expect(home.counts.casesWaiting).toBe(1);
  });

  it("shows each side's display name next to the username", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    for (const [who, displayName] of [[a, "Owen O"], [b, "Fri F"]] as const) {
      expect((await http.profilePutHandler(request("PUT", "/api/v1/friends/profile", who.id, { displayName }))).status).toBe(200);
    }
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 3 });
    const id = await sentId(await send(a.id, c.id, friend));
    expect(await sentList(a.id, c.id)).toEqual([{ id, friend: b.name, friendDisplayName: "Fri F", state: "sent" }]);
    expect(await received(b.id)).toMatchObject([{ id, from: a.name, fromDisplayName: "Owen O" }]);
  });

  it("answers a repeat to the same friend with the same row", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 3 });
    const first = await sentId(await send(a.id, c.id, friend));
    expect(await sentId(await send(a.id, c.id, friend))).toBe(first);
    expect(await rows("SELECT 1 FROM case_deliveries WHERE case_id = ?", [c.id])).toHaveLength(1);
    expect(m.track).toHaveBeenCalledTimes(1);
  });

  it("settles two simultaneous sends to the same friend into one row", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 3 });
    const both = await Promise.all([send(a.id, c.id, friend), send(a.id, c.id, friend)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await sentId(both[0].clone())).toBe(await sentId(both[1].clone()));
    expect(await rows("SELECT 1 FROM case_deliveries WHERE case_id = ?", [c.id])).toHaveLength(1);
  });

  it("goes only from the owner, only to a friend, only for a waiting case", async () => {
    const [a, b, s] = [await member("own"), await member("fri"), await member("str")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a);
    expect(await errorCode(await send(b.id, c.id, friend))).toBe("not_found");
    expect(await errorCode(await send(a.id, "nope", friend))).toBe("not_found");
    expect(await errorCode(await send(a.id, c.id, "no-such-friend"))).toBe("not_found");
    // A friendship between two other people is no route either.
    expect(await errorCode(await send(a.id, c.id, await befriend(b, s)))).toBe("not_found");
    expect((await dl.sendPostHandler(request("POST", `/api/v1/friends/cases/${c.id}/send`, a.id, { friend, extra: 1 }), c.id)).status).toBe(400);
    expect(await rows("SELECT 1 FROM case_deliveries WHERE case_id = ?", [c.id])).toEqual([]);
  });

  it.each<[string, CaseOpts]>([
    ["judged", { status: "judged" }],
    ["expired by date", { expires: new Date(Date.now() - 1000).toISOString() }],
    ["removed", { removedAt: NOW }],
  ])("refuses a case that is %s with case_closed", async (_, opts) => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, opts);
    expect(await errorCode(await send(a.id, c.id, friend))).toBe("case_closed");
  });

  it("holds at most sides - 1 deliveries per case", async () => {
    const [a, b, c2, d] = [await member("own"), await member("fri"), await member("fri"), await member("fri")];
    const [fb, fc, fd] = [await befriend(a, b), await befriend(a, c2), await befriend(a, d)];
    const two = await waitingCase(a, { sides: 2 });
    expect((await send(a.id, two.id, fb)).status).toBe(200);
    const over = await send(a.id, two.id, fc);
    expect(over.status).toBe(409);
    expect(await errorCode(over)).toBe("friend_limit");
    const four = await waitingCase(a, { sides: 4 });
    for (const f of [fb, fc, fd]) expect((await send(a.id, four.id, f)).status).toBe(200);
  });

  it("holds at most 3 live deliveries from one sender to one friend", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    for (let i = 0; i < 3; i++) expect((await send(a.id, (await waitingCase(a)).id, friend)).status).toBe(200);
    expect(await errorCode(await send(a.id, (await waitingCase(a)).id, friend))).toBe("friend_limit");
    // A case that ended no longer counts.
    await run("UPDATE cases SET status = 'judged' WHERE id = (SELECT case_id FROM case_deliveries WHERE from_id = ? LIMIT 1)", [a.id]);
    expect((await send(a.id, (await waitingCase(a)).id, friend)).status).toBe(200);
  });

  it("allows 10 sends an hour per sender", async () => {
    const a = await member("own");
    const friends = [await member("fri"), await member("fri"), await member("fri"), await member("fri")];
    const ids = await Promise.all(friends.map((f) => befriend(a, f)));
    for (let i = 0; i < 10; i++) expect((await send(a.id, (await waitingCase(a)).id, ids[i % 4])).status).toBe(200);
    expect((await send(a.id, (await waitingCase(a)).id, ids[3])).status).toBe(429);
  });
});

describe("hidden recipients", () => {
  type Hide = (sender: Member, target: Member) => Promise<void>;
  const hides: [string, Hide][] = [
    ["who blocked the sender from a case side", async (s, t) => caseSideBlock(t.id, s.id)],
    ["blocked by their age", async (_, t) => setUser(t.id, hold.blocked)],
    ["refused for their region", async (_, t) => setUser(t.id, hold.region)],
    ["waiting for a parent", async (_, t) => setUser(t.id, hold.parent)],
  ];

  for (const [label, hide] of hides) {
    it(`stores a send to a friend ${label} for the sender only`, async () => {
      const [a, b, other] = [await member("own"), await member("fri"), await member("fri")];
      const friend = await befriend(a, b);
      const c = await waitingCase(a, { sides: 2 });
      await hide(a, b);
      m.track.mockClear();
      const res = await send(a.id, c.id, friend);
      expect(res.status).toBe(200);
      const id = await sentId(res);
      expect(await rows("SELECT hidden FROM case_deliveries WHERE id = ?", [id])).toEqual([{ hidden: 1 }]);
      expect(await sentList(a.id, c.id)).toEqual([{ id, friend: b.name, friendDisplayName: null, state: "sent" }]);
      // An age-held recipient is refused at the gate, so the list is read from the table.
      expect(await rows("SELECT 1 FROM case_deliveries WHERE to_id = ? AND hidden = 0", [b.id])).toEqual([]);
      expect((await open(b.id, id)).status).toBeGreaterThanOrEqual(400);
      expect((await decline(b.id, id)).status).toBeGreaterThanOrEqual(400);
      expect(m.track).not.toHaveBeenCalled();
      // The hidden row counts against the case's cap like a shown one.
      expect(await errorCode(await send(a.id, c.id, await befriend(a, other)))).toBe("friend_limit");
    });
  }

  it("keeps a send to a recipient with 30 waiting cases out of their list", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    for (let i = 0; i < 30; i++) {
      await run("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?)", [
        `full-${i}-${b.id}`,
        (await waitingCase(a)).id,
        `far-${i}-${b.id}`,
        b.id,
        NOW,
      ]);
    }
    const res = await send(a.id, (await waitingCase(a)).id, friend);
    expect(res.status).toBe(200);
    expect(await rows("SELECT hidden FROM case_deliveries WHERE id = ?", [await sentId(res)])).toEqual([{ hidden: 1 }]);
  });

  it("drops a delivery from the list once the sender is blocked from a case side or held by their age", async () => {
    const [a, b, c2] = [await member("own"), await member("fri"), await member("fri")];
    const [fb, fc] = [await befriend(a, b), await befriend(a, c2)];
    const k = await waitingCase(a, { sides: 4 });
    await send(a.id, k.id, fb);
    await send(a.id, k.id, fc);
    expect(await received(b.id)).toHaveLength(1);
    await caseSideBlock(b.id, a.id);
    expect(await received(b.id)).toEqual([]);
    await setUser(a.id, hold.blocked);
    expect(await received(c2.id)).toEqual([]);
  });
});

describe("opening, declining and withdrawing", () => {
  it("hands back the current invite token and nothing else, and takes no seat", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const c = await waitingCase(a);
    const id = await sentId(await send(a.id, c.id, await befriend(a, b)));
    const res = await open(b.id, id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ invite: c.token });
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ?", [c.id])).toEqual([]);
    // Only the respond screen's open takes the seat, and the delivery still gives the same token.
    expect((await respondOpen(b.id, c.token)).status).toBe(200);
    expect(await rows("SELECT party, user_id FROM case_seats WHERE case_id = ?", [c.id])).toEqual([{ party: "b", user_id: b.id }]);
    expect(await (await open(b.id, id)).json()).toEqual({ invite: c.token });
    expect(await rows("SELECT 1 FROM case_seats WHERE case_id = ?", [c.id])).toHaveLength(1);
  });

  it("gives the current token after the link was rotated", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const c = await waitingCase(a);
    const id = await sentId(await send(a.id, c.id, await befriend(a, b)));
    const token = inviteToken(c.id, "rotated")!;
    await run("UPDATE cases SET invite_nonce = 'rotated', invite_hash = ? WHERE id = ?", [inviteHash(token), c.id]);
    expect(await (await open(b.id, id)).json()).toEqual({ invite: token });
  });

  it("opens only for the recipient, and names why a closed case cannot be opened", async () => {
    const [a, b, s] = [await member("own"), await member("fri"), await member("str")];
    const friend = await befriend(a, b);
    const sendOne = async () => {
      const c = await waitingCase(a);
      return { c, id: await sentId(await send(a.id, c.id, friend)) };
    };
    const live = await sendOne();
    expect((await open(s.id, live.id)).status).toBe(404);
    expect((await open(a.id, live.id)).status).toBe(404);
    expect(await errorCode(await open(b.id, "nope"))).toBe("not_found");
    const expired = await sendOne();
    await run("UPDATE cases SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), expired.c.id]);
    expect(await errorCode(await open(b.id, expired.id))).toBe("case_expired");
    const judged = await sendOne();
    await run("UPDATE cases SET status = 'judged' WHERE id = ?", [judged.c.id]);
    expect(await errorCode(await open(b.id, judged.id))).toBe("case_closed");
    const gone = await sendOne();
    await run("UPDATE cases SET removed_at = ? WHERE id = ?", [NOW, gone.c.id]);
    expect(await errorCode(await open(b.id, gone.id))).toBe("removed");
  });

  it("stops listing a case once it is judged, removed or expired", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const cases: Waiting[] = [];
    for (let i = 0; i < 3; i++) {
      const c = await waitingCase(a);
      cases.push(c);
      await send(a.id, c.id, friend);
    }
    expect(await received(b.id)).toHaveLength(3);
    await run("UPDATE cases SET status = 'judged' WHERE id = ?", [cases[0].id]);
    await run("UPDATE cases SET removed_at = ? WHERE id = ?", [NOW, cases[1].id]);
    await run("UPDATE cases SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), cases[2].id]);
    expect(await received(b.id)).toEqual([]);
    for (const c of cases) expect(await sentList(a.id, c.id)).toEqual([]);
  });

  it("declines for the recipient only, and the sender still sees it as sent", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 3 });
    const id = await sentId(await send(a.id, c.id, friend));
    expect(await (await decline(b.id, id)).json()).toEqual({ declined: true });
    expect(await received(b.id)).toEqual([]);
    expect((await open(b.id, id)).status).toBe(404);
    expect((await decline(b.id, id)).status).toBe(404);
    expect(await sentList(a.id, c.id)).toEqual([{ id, friend: b.name, friendDisplayName: null, state: "sent" }]);
    // A repeat is the same row, and the declined row keeps counting.
    expect(await sentId(await send(a.id, c.id, friend))).toBe(id);
    expect(await received(b.id)).toEqual([]);
  });

  it("withdraws for both sides, and only for the sender", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const c = await waitingCase(a);
    const friend = await befriend(a, b);
    const id = await sentId(await send(a.id, c.id, friend));
    expect((await withdraw(b.id, c.id, id)).status).toBe(404);
    expect((await withdraw(a.id, "other-case", id)).status).toBe(404);
    expect(await (await withdraw(a.id, c.id, id)).json()).toEqual({ withdrawn: true });
    expect(await received(b.id)).toEqual([]);
    expect(await sentList(a.id, c.id)).toEqual([]);
    expect((await open(b.id, id)).status).toBe(404);
    expect((await withdraw(a.id, c.id, id)).status).toBe(404);
    expect((await send(a.id, c.id, friend)).status).toBe(200);
  });

  it("keeps a decline final: withdrawing a declined delivery does not let a resend through", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const c = await waitingCase(a);
    const friend = await befriend(a, b);
    const id = await sentId(await send(a.id, c.id, friend));
    await decline(b.id, id);
    expect(await (await withdraw(a.id, c.id, id)).json()).toEqual({ withdrawn: true });
    expect(await sentList(a.id, c.id)).toEqual([]);
    expect((await withdraw(a.id, c.id, id)).status).toBe(404);
    await send(a.id, c.id, friend);
    expect(await received(b.id)).toEqual([]);
    expect(await rows("SELECT status, hidden FROM case_deliveries WHERE case_id = ?", [c.id])).toEqual([{ status: "declined", hidden: 1 }]);
  });

  it("answers a resend after a withdraw like a fresh send, whatever the first one became", async () => {
    type Path = [string, (a: Member, b: Member, c: Waiting, friend: string) => Promise<string>];
    const paths: Path[] = [
      ["a plain send", async (a, _b, c, friend) => sentId(await send(a.id, c.id, friend))],
      [
        "a pending one withdrawn",
        async (a, _b, c, friend) => {
          const id = await sentId(await send(a.id, c.id, friend));
          await withdraw(a.id, c.id, id);
          return sentId(await send(a.id, c.id, friend));
        },
      ],
      [
        "a declined one withdrawn",
        async (a, b, c, friend) => {
          const id = await sentId(await send(a.id, c.id, friend));
          await decline(b.id, id);
          await withdraw(a.id, c.id, id);
          const again = await send(a.id, c.id, friend);
          expect(again.status).toBe(200);
          const fresh = await sentId(again);
          expect(fresh).not.toBe(id);
          expect(await received(b.id)).toEqual([]);
          return fresh;
        },
      ],
      [
        "a hidden one withdrawn",
        async (a, b, c, friend) => {
          await setUser(b.id, hold.region);
          const id = await sentId(await send(a.id, c.id, friend));
          await withdraw(a.id, c.id, id);
          return sentId(await send(a.id, c.id, friend));
        },
      ],
    ];
    const seen: unknown[] = [];
    for (const [label, path] of paths) {
      const [a, b, other] = [await member("own"), await member("fri"), await member("fri")];
      const friend = await befriend(a, b);
      const c = await waitingCase(a, { sides: 2 });
      const id = await path(a, b, c, friend);
      const list = await sentList(a.id, c.id);
      expect(list, label).toEqual([{ id, friend: b.name, friendDisplayName: null, state: "sent" }]);
      expect(await rows("SELECT COUNT(*) AS n FROM case_deliveries WHERE case_id = ? AND status != 'withdrawn'", [c.id]), label).toEqual([{ n: 1 }]);
      // The cap holds the same way.
      expect(await errorCode(await send(a.id, c.id, await befriend(a, other))), label).toBe("friend_limit");
      seen.push({ shape: list.map(({ friend: f, state }) => ({ f: f === b.name, state })), idLen: id.length });
    }
    for (const one of seen) expect(one).toEqual(seen[0]);
  });

  it("frees the case's slot when a declined delivery is withdrawn, as a pending one does", async () => {
    const [a, b, other] = [await member("own"), await member("fri"), await member("fri")];
    const friend = await befriend(a, b);
    const c = await waitingCase(a, { sides: 2 });
    const id = await sentId(await send(a.id, c.id, friend));
    await decline(b.id, id);
    await withdraw(a.id, c.id, id);
    expect((await send(a.id, c.id, await befriend(a, other))).status).toBe(200);
  });

  it("leaves the idle-seat rule alone: an idle seat frees for the next person and the delivery still opens", async () => {
    const [a, b, d] = [await member("own"), await member("fri"), await member("fri")];
    const c = await waitingCase(a, { sides: 2 });
    const idB = await sentId(await send(a.id, c.id, await befriend(a, b)));
    expect((await respondOpen(b.id, c.token)).status).toBe(200);
    expect((await respondOpen(d.id, c.token)).status).toBe(409);
    const idle = new Date(Date.now() - 31 * 60_000).toISOString();
    await run("UPDATE case_seats SET opened_at = ?, seen_at = ?, typing_at = NULL WHERE case_id = ?", [idle, idle, c.id]);
    expect((await respondOpen(d.id, c.token)).status).toBe(200);
    expect(await rows("SELECT user_id FROM case_seats WHERE case_id = ?", [c.id])).toEqual([{ user_id: d.id }]);
    expect((await open(b.id, idB)).status).toBe(200);
  });
});

describe("unfriend and block", () => {
  it("deletes the deliveries between two people when one unfriends, and no others", async () => {
    const [a, b, c] = [await member("own"), await member("fri"), await member("fri")];
    const [fb, fc] = [await befriend(a, b), await befriend(a, c)];
    const ab = await waitingCase(a, { sides: 3 });
    await send(a.id, ab.id, fb);
    await send(a.id, ab.id, fc);
    await send(b.id, (await waitingCase(b)).id, fb);
    expect((await rq.friendDeleteHandler(request("DELETE", `/api/v1/friends/${fb}`, b.id), fb)).status).toBe(200);
    expect(await rows("SELECT from_id, to_id FROM case_deliveries WHERE from_id IN (?, ?, ?)", [a.id, b.id, c.id])).toEqual([{ from_id: a.id, to_id: c.id }]);
  });

  it("deletes them in both directions when one blocks", async () => {
    const [a, b, c] = [await member("own"), await member("fri"), await member("fri")];
    const [fb, fc] = [await befriend(a, b), await befriend(a, c)];
    const ab = await waitingCase(a, { sides: 3 });
    await send(a.id, ab.id, fb);
    await send(a.id, ab.id, fc);
    await send(b.id, (await waitingCase(b)).id, fb);
    await addFriendBlock(a.id, b.id, b.name);
    expect(await rows("SELECT from_id, to_id FROM case_deliveries WHERE from_id IN (?, ?, ?)", [a.id, b.id, c.id])).toEqual([{ from_id: a.id, to_id: c.id }]);
  });
});

describe("export", () => {
  it("lists deliveries by username, never a case or delivery id", async () => {
    const [a, b, c] = [await member("own"), await member("fri"), await member("fri")];
    const [fb, fc] = [await befriend(a, b), await befriend(a, c)];
    const k = await waitingCase(a, { sides: 3 });
    const one = await sentId(await send(a.id, k.id, fb));
    const two = await sentId(await send(a.id, k.id, fc));
    await decline(c.id, two);
    const inbound = await waitingCase(b);
    const three = await sentId(await send(b.id, inbound.id, fb));
    const mine = await friendsExport(a.id);
    expect(mine.deliveriesSent).toHaveLength(2);
    expect(mine.deliveriesSent).toEqual(expect.arrayContaining([{ username: b.name, displayName: null, createdAt: expect.any(String) }, { username: c.name, displayName: null, createdAt: expect.any(String) }]));
    expect(mine.deliveriesReceived).toEqual([{ username: b.name, displayName: null, status: "pending", createdAt: expect.any(String) }]);
    const text = JSON.stringify(mine);
    for (const secret of [k.id, inbound.id, one, two, three, k.token, inbound.token]) expect(text).not.toContain(secret);
    const theirs = await friendsExport(b.id);
    expect(theirs.deliveriesReceived).toEqual([{ username: a.name, displayName: null, status: "pending", createdAt: expect.any(String) }]);
    expect((await friendsExport(c.id)).deliveriesReceived).toEqual([{ username: a.name, displayName: null, status: "declined", createdAt: expect.any(String) }]);
    expect(JSON.stringify(theirs)).not.toContain(k.id);
  });

  it("leaves out a delivery from a sender held by their age", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    await send(a.id, (await waitingCase(a)).id, friend);
    await setUser(a.id, hold.blocked);
    expect((await friendsExport(b.id)).deliveriesReceived).toEqual([]);
  });

  it("leaves out a delivery that was hidden from its recipient", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const friend = await befriend(a, b);
    await setUser(b.id, hold.blocked);
    await send(a.id, (await waitingCase(a)).id, friend);
    expect((await friendsExport(b.id)).deliveriesReceived).toEqual([]);
    expect((await friendsExport(a.id)).deliveriesSent).toHaveLength(1);
  });
});

describe("retention", () => {
  it("drops a delivery 30 days after its case ended, or with the case, and keeps the rest", async () => {
    const [a, b] = [await member("own"), await member("fri")];
    const old = new Date(Date.now() - 31 * DAY).toISOString();
    const recent = new Date(Date.now() - 29 * DAY).toISOString();
    const seed = async (label: string, opts: CaseOpts, keep: boolean) => {
      const c = await waitingCase(a, opts);
      const id = `d-${label}-${c.id}`;
      await run("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?)", [id, c.id, a.id, b.id, NOW]);
      return { id, keep };
    };
    const seeded = [
      await seed("judged-old", { status: "judged", judgedAt: old }, false),
      await seed("judged-new", { status: "judged", judgedAt: recent }, true),
      await seed("expired-old", { status: "expired", expires: old }, false),
      await seed("expired-new", { status: "expired", expires: recent }, true),
      await seed("lapsed-old", { expires: old }, false),
      await seed("removed-old", { removedAt: old }, false),
      await seed("removed-new", { removedAt: recent }, true),
      await seed("waiting", {}, true),
    ];
    await run("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES ('d-orphan', 'no-such-case', ?, ?, 'pending', 0, ?)", [a.id, b.id, NOW]);
    expect(await pruneDeliveries(new Date())).toBe(seeded.filter((s) => !s.keep).length + 1);
    const left = (await rows("SELECT id FROM case_deliveries WHERE to_id = ?", [b.id])).map((r) => String(r.id)).sort();
    expect(left).toEqual(seeded.filter((s) => s.keep).map((s) => s.id).sort());
  });
});
