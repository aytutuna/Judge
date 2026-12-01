import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), isSameOrigin: vi.fn() }));

vi.mock("@/lib/auth", () => ({
  getViewer: m.getViewer,
  isSameOrigin: m.isSameOrigin,
  authConfigured: () => true,
  resolveViewer: async (req: Request) => ({ viewer: (await m.getViewer(req)) ?? null, deadBearer: false }),
  hasDeadBearer: async () => false,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));
vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-display-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
const http = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const { checkDisplayName } = await import("../lib/friends/displayname");
const { createCode } = await import("../lib/friends/codes");
const { friendsExport } = await import("../lib/friends/export");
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

async function account(): Promise<string> {
  const id = `acct-${++n}`;
  await (await getDb()).execute({ sql: 'INSERT INTO "user" (id, age_confirmed_at, age_dob_at) VALUES (?, ?, ?)', args: [id, NOW, NOW] });
  return id;
}

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string };
const put = (user: string, body: unknown) => http.profilePutHandler(request("PUT", "/api/v1/friends/profile", user, body));
const errorCode = async (res: Response) => ((await res.json()) as { code: string }).code;
const rows = async (sql: string, args: string[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));

async function member(shown?: string | null): Promise<Member> {
  const id = await account();
  const name = uname("dn");
  const res = await put(id, shown === undefined ? { username: name } : { username: name, displayName: shown });
  expect(res.status, name).toBe(200);
  return { id, name };
}

const setDisplay = (user: string, displayName: unknown) => put(user, { displayName });
const profileOf = async (user: string) =>
  ((await (await http.friendsGetHandler(request("GET", "/api/v1/friends", user))).json()) as { profile: { username: string; displayName: string | null } }).profile;
const search = async (user: string, q: string) =>
  ((await (await http.searchGetHandler(request("GET", `/api/v1/friends/search?q=${encodeURIComponent(q)}`, user))).json()) as { results: { username: string; displayName: string | null; relation: string }[] }).results;
const sendTo = async (from: Member, to: Member) =>
  (await (await rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from.id, { username: to.name }))).json()) as { id: string };

beforeEach(() => {
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
  m.isSameOrigin.mockReturnValue(true);
});

describe("the display name rules", () => {
  it("trims, folds whitespace and counts characters, not UTF-16 units", () => {
    expect(checkDisplayName("  Sam   Rivera ")).toEqual({ ok: true, value: "Sam Rivera" });
    expect(checkDisplayName("Zoë")).toEqual({ ok: true, value: "Zoë" });
    expect(checkDisplayName("ü".repeat(30))).toMatchObject({ ok: true });
    expect(checkDisplayName("😀".repeat(30))).toMatchObject({ ok: true });
    expect(checkDisplayName("😀".repeat(31))).toEqual({ ok: false, code: "display_name_invalid" });
    expect(checkDisplayName("a".repeat(31))).toEqual({ ok: false, code: "display_name_invalid" });
  });

  it("reads an empty name as none", () => {
    for (const empty of ["", "   ", null]) expect(checkDisplayName(empty)).toEqual({ ok: true, value: null });
  });

  it("refuses control, invisible and odd space characters", () => {
    const bad = ["a\u0000b", "a\nb", "a\tb", "a​b", "a‮b", "a­b", "a b", "a b", "a　b", "﻿ab", "a\ud800b", "ab"];
    for (const name of bad) expect(checkDisplayName(name), JSON.stringify(name)).toEqual({ ok: false, code: "display_name_invalid" });
  });

  it("refuses names that draw nothing or stack marks", () => {
    const blank = ["ㅤㅤ", "ﾠ", "⠀⠀", "ᅟ", "͸", "́", "a͏b", "a" + "̶".repeat(29)];
    for (const name of blank) expect(checkDisplayName(name), JSON.stringify(name)).toEqual({ ok: false, code: "display_name_invalid" });
    expect(checkDisplayName("Zoé")).toMatchObject({ ok: true });
  });

  it("keeps the joiners that Persian and emoji need, and only between letters or emoji", () => {
    expect(checkDisplayName("می‌خواهم")).toMatchObject({ ok: true });
    expect(checkDisplayName("Dev \u{1F469}‍\u{1F4BB}")).toMatchObject({ ok: true });
    for (const name of ["‍ab", "ab‍", "a‍‍b", "a ‌b"]) {
      expect(checkDisplayName(name), JSON.stringify(name)).toEqual({ ok: false, code: "display_name_invalid" });
    }
  });

  it("refuses the username screen's words when they are dotted, dashed, accented or punctuated", () => {
    for (const name of ["f.u.c.k", "f-u-c-k", "N.A.Z.I", "h.i.t.l.e.r", "kill-yourself", "kill_yourself", "nazi!", "kys.", "o.r.o.s.p.u", "s-i-k-t-i-r", "f́úck", "oróspu"]) {
      expect(checkDisplayName(name), name).toEqual({ ok: false, code: "display_name_unavailable" });
    }
    expect(checkDisplayName("Anna-Marie O'Neil")).toMatchObject({ ok: true });
  });

  it("refuses a name that poses as staff or as a party label", () => {
    for (const name of ["Judge Support", "Official Moderator", "okjudge", "Party A", "Side b", "Admin", "J.u.d.g.e"]) {
      expect(checkDisplayName(name), name).toEqual({ ok: false, code: "display_name_unavailable" });
    }
    for (const name of ["Padmini", "Judy"]) expect(checkDisplayName(name), name).toMatchObject({ ok: true });
  });

  it("refuses links, handles and phone numbers", () => {
    for (const name of ["snap@kidz", "www.kidz.com", "kidz.com", "https://x.co/a", "call 416 555 0199", "t.me/kidz"]) {
      expect(checkDisplayName(name), name).toEqual({ ok: false, code: "display_name_invalid" });
    }
    expect(checkDisplayName("Dr. Sam Lee 3rd")).toMatchObject({ ok: true });
  });

  it("refuses what the username screen refuses, in words and across spaces", () => {
    for (const name of ["fuck you", "Big Shit", "n1gger", "f u c k", "i am a n i g g e r", "Heil Hitler", "kill yourself", "1488"]) {
      expect(checkDisplayName(name), name).toEqual({ ok: false, code: "display_name_unavailable" });
    }
  });

  it("keeps ordinary names, including ones that contain a bad word inside a good one", () => {
    for (const name of ["Sam", "Scunthorpe Lee", "Jo Classic", "Ayşe Yılmaz", "Nigar Aliyeva", "Anna-Marie O'Neil", "Ana (Mom)"]) {
      expect(checkDisplayName(name), name).toMatchObject({ ok: true });
    }
  });

  it("refuses anything that is not a string", () => {
    for (const bad of [5, {}, [], true]) expect(checkDisplayName(bad)).toEqual({ ok: false, code: "display_name_invalid" });
  });
});

describe("setting it through the profile route", () => {
  it("joins with a username and a display name, and shows both on the profile", async () => {
    const user = await account();
    const res = await put(user, { username: uname("dn"), displayName: " Sam R " });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { profile: { displayName: string } }).profile.displayName).toBe("Sam R");
    expect((await profileOf(user)).displayName).toBe("Sam R");
  });

  it("starts empty, sets, changes with no wait, and clears with an empty string or null", async () => {
    const { id } = await member();
    expect((await profileOf(id)).displayName).toBeNull();
    expect((await setDisplay(id, "First")).status).toBe(200);
    expect((await setDisplay(id, "Second")).status).toBe(200);
    expect((await profileOf(id)).displayName).toBe("Second");
    expect((await setDisplay(id, "")).status).toBe(200);
    expect((await profileOf(id)).displayName).toBeNull();
    await setDisplay(id, "Third");
    expect((await setDisplay(id, null)).status).toBe(200);
    expect((await profileOf(id)).displayName).toBeNull();
    expect(await rows("SELECT display_name FROM friend_profiles WHERE user_id = ?", [id])).toEqual([{ display_name: null }]);
  });

  it("needs a profile first, and a username or a display name in the body", async () => {
    const lone = await account();
    const res = await setDisplay(lone, "Nobody");
    expect([res.status, await errorCode(res)]).toEqual([403, "username_required"]);
    const { id } = await member();
    expect((await put(id, {})).status).toBe(400);
    expect((await put(id, { displayName: 5 })).status).toBe(400);
    expect((await put(id, { displayName: "x", other: 1 })).status).toBe(400);
  });

  it("refuses a bad or offensive display name with 400, changing nothing", async () => {
    const { id } = await member("Keep Me");
    const bad = await setDisplay(id, "a".repeat(31));
    expect([bad.status, await errorCode(bad)]).toEqual([400, "invalid"]);
    const rude = await setDisplay(id, "fuck off");
    expect([rude.status, await errorCode(rude)]).toEqual([400, "invalid"]);
    expect((await profileOf(id)).displayName).toBe("Keep Me");
  });

  it("changes nothing when the username part fails", async () => {
    const { id } = await member("Stay");
    const res = await put(id, { username: "fuck_off_now", displayName: "Gone" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await profileOf(id)).displayName).toBe("Stay");
  });

  it("limits changes to 5 a day, and a repeat of the same name is free", async () => {
    const { id } = await member();
    for (let i = 0; i < 5; i++) expect((await setDisplay(id, `Name ${"abcde"[i]}`)).status).toBe(200);
    expect((await setDisplay(id, "Name e")).status).toBe(200);
    const sixth = await setDisplay(id, "Name f");
    expect([sixth.status, await errorCode(sixth)]).toEqual([429, "rate_limited"]);
    expect((await profileOf(id)).displayName).toBe("Name e");
  });

  it("survives a username change and goes with leaving Friends", async () => {
    const { id } = await member("Stays");
    expect((await put(id, { username: uname("dn") })).status).toBe(200);
    expect((await profileOf(id)).displayName).toBe("Stays");
    await http.profileDeleteHandler(request("DELETE", "/api/v1/friends/profile", id));
    expect(await rows("SELECT 1 FROM friend_profiles WHERE user_id = ?", [id])).toEqual([]);
  });
});

describe("where another person's display name shows", () => {
  it("is in search, code lookup, requests both ways, the friends list and the accept answer", async () => {
    const [a, b] = [await member("Alice A"), await member("Bob B")];
    const c = await member();
    expect(await search(a.id, b.name)).toEqual([{ username: b.name, displayName: "Bob B", relation: "none" }]);
    expect(await search(a.id, c.name)).toEqual([{ username: c.name, displayName: null, relation: "none" }]);
    const code = (await createCode(b.id))!.code;
    const looked = await http.codeLookupHandler(request("POST", "/api/v1/friends/code/lookup", a.id, { code }));
    expect(await looked.json()).toEqual({ username: b.name, displayName: "Bob B", relation: "none" });

    const sent = await sendTo(a, b);
    const lists = async (user: string) => (await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", user))).json()) as { incoming: { username: string; displayName: string | null }[]; outgoing: { username: string; displayName: string | null }[] };
    expect((await lists(b.id)).incoming).toMatchObject([{ username: a.name, displayName: "Alice A" }]);
    expect((await lists(a.id)).outgoing).toMatchObject([{ username: b.name, displayName: "Bob B" }]);
    const accepted = await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${sent.id}/accept`, b.id), sent.id);
    expect(((await accepted.json()) as { friend: unknown }).friend).toMatchObject({ username: a.name, displayName: "Alice A" });
    const home = async (user: string) => ((await (await http.friendsGetHandler(request("GET", "/api/v1/friends", user))).json()) as { friends: unknown[] }).friends;
    expect(await home(a.id)).toMatchObject([{ username: b.name, displayName: "Bob B" }]);
    expect(await home(b.id)).toMatchObject([{ username: a.name, displayName: "Alice A" }]);
  });

  it("shows a request to a held person with the same shape as any other", async () => {
    const [a, held, plain] = [await member(), await member("Held H"), await member("Plain P")];
    await (await getDb()).execute({ sql: 'UPDATE "user" SET age_blocked_at = ?, age_block_final = ? WHERE id = ?', args: [NOW, "1", held.id] });
    await sendTo(a, held);
    await sendTo(a, plain);
    const out = ((await (await rq.requestsGetHandler(request("GET", "/api/v1/friends/requests", a.id))).json()) as { outgoing: Record<string, unknown>[] }).outgoing;
    expect(out.map((r) => Object.keys(r).sort())).toEqual([Object.keys(out[0]).sort(), Object.keys(out[0]).sort()]);
    expect(out.map((r) => r.displayName).sort()).toEqual(["Held H", "Plain P"]);
  });

  it("is in the account download for the account and for the people in it", async () => {
    const [a, b] = [await member("Mine Mine"), await member("Theirs T")];
    const sent = await sendTo(a, b);
    let data = await friendsExport(a.id);
    expect(data.displayName).toBe("Mine Mine");
    expect(data.requestsSent).toMatchObject([{ username: b.name, displayName: "Theirs T" }]);
    await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${sent.id}/accept`, b.id), sent.id);
    data = await friendsExport(a.id);
    expect(data.friends).toMatchObject([{ username: b.name, displayName: "Theirs T" }]);
    expect((await friendsExport(b.id)).requestsReceived).toEqual([]);
  });

  it("is removed with the account", async () => {
    const { id } = await member("Gone Soon");
    await removeUserData(id);
    expect(await rows("SELECT 1 FROM friend_profiles WHERE user_id = ?", [id])).toEqual([]);
  });
});
