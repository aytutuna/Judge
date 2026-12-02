import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Friend emails against a temporary database with the real Friends code:
 * who gets one, in what language, and the one-click unsubscribe.
 */

const m = vi.hoisted(() => ({ getViewer: vi.fn(), track: vi.fn(), send: vi.fn(), pending: [] as Promise<void>[], hang: false }));

vi.mock("@/lib/background", () => ({
  runInBackground: (_label: string, fn: () => Promise<void>) => void m.pending.push(fn()),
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
    configuredOrigin: () => "https://judge.test",
    getAuth: async () => ({
      $context: Promise.resolve({ internalAdapter: { findUserById: async (id: string) => ({ id, email: `${id}@judge.local` }) } }),
    }),
    welcomeClaim: (email: string) => `claim:${email}`,
    deleteAuthUser: async (id: string) => {
      await (await getDb()).execute({ sql: 'DELETE FROM "user" WHERE id = ?', args: [id] });
    },
  };
});
vi.mock("@/lib/push/queue", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/push/queue")>();
  return { ...real, queuePush: (...a: Parameters<typeof real.queuePush>) => (m.hang ? new Promise<number>(() => {}) : real.queuePush(...a)) };
});
vi.mock("@/lib/analytics/track", () => ({ track: m.track }));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  emailConfigured: () => true,
  sendFriendEmail: m.send,
}));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friend-email-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
await (await getDb()).execute(
  'CREATE TABLE IF NOT EXISTS "user" (id TEXT PRIMARY KEY, email TEXT, age_confirmed_at TEXT, age_blocked_at TEXT, age_block_final TEXT, age_block_final_at TEXT, age_dob TEXT, age_dob_at TEXT, age_signal TEXT, age_signal_at TEXT, age_country TEXT, age_quebec TEXT, age_region_lifted_at TEXT, age_parent TEXT)',
);
await (await getDb()).execute("CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, userId TEXT, expiresAt TEXT)");
const profile = await import("../lib/friends/http");
const rq = await import("../lib/friends/requests-http");
const blockHttp = await import("../lib/blocks/http");
const { registerDevice, setPreferences, getEventSwitches } = await import("../lib/push/db");
const { friendEmailContent } = await import("../lib/email");
const { friendText } = await import("../lib/friends/label");
const { unsubscribeToken, unsubscribeUrl } = await import("../lib/friends/unsubscribe");
const unsubscribeRoute = await import("../app/unsubscribe/friends/route");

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
const freshIp = () => `10.9.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const NOW = new Date().toISOString();
const DIGITS = "2346789";
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));

function uname(prefix: string): string {
  let k = ++n;
  let tail = "";
  do {
    tail = `q${DIGITS[k % DIGITS.length]}${tail}`;
    k = Math.floor(k / DIGITS.length);
  } while (k > 0);
  return `${prefix}${tail}`;
}

function request(method: string, url: string, user: string, body?: unknown): Request {
  return new Request(`http://localhost:3700${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": freshIp(), "x-test-user": user },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type Member = { id: string; name: string; displayName: string | null };

async function member(displayName: string | null = null): Promise<Member> {
  const id = `acct-${++n}`;
  await run('INSERT INTO "user" (id, email, age_confirmed_at, age_dob_at) VALUES (?, ?, ?, ?)', [id, `${id}@judge.local`, NOW, NOW]);
  const name = uname("fe");
  const res = await profile.profilePutHandler(request("PUT", "/api/v1/friends/profile", id, displayName ? { username: name, displayName } : { username: name }));
  expect(res.status).toBe(200);
  return { id, name, displayName };
}

async function caseIn(owner: string, lang: string) {
  await (await import("../lib/cases/db")).ensureCaseTables();
  await run(
    "INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, expires_at, created_at, updated_at) VALUES (?, ?, 'judged', 'f', ?, 'n', ?, ?, ?, ?)",
    [`case-${owner}`, owner, lang, `h-${owner}`, NOW, NOW, NOW],
  );
}

const forgetLang = (id: string) => run("UPDATE friend_profiles SET lang = NULL WHERE user_id = ?", [id]);
const send = (from: string, body: unknown) => rq.requestPostHandler(request("POST", "/api/v1/friends/requests", from, body));
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;
const flush = async () => void (await Promise.all(m.pending.splice(0)));
const sent = () => m.send.mock.calls.map((c) => c[0] as Record<string, unknown>);

beforeEach(() => {
  m.send.mockReset().mockResolvedValue(undefined);
  m.getViewer.mockImplementation(async (r: Request) => {
    const id = r.headers.get("x-test-user");
    if (!id) return null;
    return { user: { id, email: `${id}@judge.local`, name: "T", image: null }, sessionId: `s-${id}`, via: "bearer" };
  });
});

describe("friend emails", () => {
  it("a request emails the receiver with the sender's name and username", async () => {
    const [a, b] = [await member("Alex"), await member()];
    const id = await idOf(await send(a.id, { username: b.name }));
    expect(id).toBeTruthy();
    await flush();
    expect(sent()).toEqual([
      expect.objectContaining({
        to: `${b.id}@judge.local`,
        kind: "friendRequest",
        lang: "en",
        displayName: "Alex",
        username: a.name,
        url: "https://judge.test/friends/requests",
        unsubscribeUrl: unsubscribeUrl("https://judge.test", b.id, "en"),
      }),
    ]);
  });

  it("an accepted request emails the sender, in the language of their newest device", async () => {
    const [a, b] = [await member(), await member("Bo")];
    await forgetLang(a.id);
    await registerDevice(a.id, `sess-${a.id}`, "dev-a-0000000001", { platform: "ios", token: "tok-a-".padEnd(48, "e"), appVersion: "1", locale: "tr" });
    const id = await idOf(await send(a.id, { username: b.name }));
    await flush();
    m.send.mockClear();
    expect((await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, b.id), id)).status).toBe(200);
    await flush();
    expect(sent()).toEqual([expect.objectContaining({ to: `${a.id}@judge.local`, kind: "friendAccepted", lang: "tr", displayName: "Bo", username: b.name, url: "https://judge.test/friends" })]);
  });

  it("without a device it falls back to the language of the account's latest case", async () => {
    const [a, b] = [await member(), await member()];
    await forgetLang(b.id);
    await caseIn(b.id, "tr");
    await send(a.id, { username: b.name });
    await flush();
    expect(sent()).toEqual([expect.objectContaining({ to: `${b.id}@judge.local`, lang: "tr" })]);
  });

  it("the email switch of the event turns it off, and the others stay on", async () => {
    const [a, b] = [await member(), await member()];
    await setPreferences(b.id, { events: { friend_request: { email: false } } });
    await send(a.id, { username: b.name });
    await flush();
    expect(sent()).toEqual([]);
    // Turning the request email off does not touch the accepted one.
    const c = await member();
    await setPreferences(c.id, { events: { friend_request: { email: false } } });
    const id = await idOf(await send(c.id, { username: a.name }));
    await flush();
    m.send.mockClear();
    await rq.requestAcceptHandler(request("POST", `/api/v1/friends/requests/${id}/accept`, a.id), id);
    await flush();
    expect(sent()).toEqual([expect.objectContaining({ kind: "friendAccepted", to: `${c.id}@judge.local` })]);
  });

  it("nothing goes to someone who blocked the sender", async () => {
    const [a, b] = [await member(), await member()];
    expect((await blockHttp.blockPostHandler(request("POST", "/api/v1/blocks", b.id, { username: a.name }))).status).toBe(200);
    await send(a.id, { username: b.name });
    await flush();
    expect(sent()).toEqual([]);
  });

  it("the request does not wait for the email", async () => {
    const [a, b] = [await member(), await member()];
    let release = () => {};
    m.send.mockImplementation(() => new Promise<void>((r) => (release = r)));
    expect((await send(a.id, { username: b.name })).status).toBe(200);
    expect(m.pending.length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(m.send).toHaveBeenCalled());
    release();
    await flush();
  });
});

describe("friend event timing", () => {
  it("a push that never finishes does not delay the response", async () => {
    const [a, b] = [await member(), await member()];
    m.hang = true;
    try {
      expect((await send(a.id, { username: b.name })).status).toBe(200);
    } finally {
      m.hang = false;
      m.pending.splice(0);
    }
  });
});

describe("friend email language from the profile", () => {
  it("a recipient with no device, case or consent gets the language their profile was made in", async () => {
    const a = await member();
    const bid = `acct-${++n}`;
    await run('INSERT INTO "user" (id, email, age_confirmed_at, age_dob_at) VALUES (?, ?, ?, ?)', [bid, `${bid}@judge.local`, NOW, NOW]);
    const bname = uname("fe");
    expect((await profile.profilePutHandler(request("PUT", "/api/v1/friends/profile?lang=tr", bid, { username: bname }))).status).toBe(200);
    await send(a.id, { username: bname });
    await flush();
    expect(sent().filter((x) => x.to === `${bid}@judge.local`)).toEqual([expect.objectContaining({ lang: "tr" })]);
  });

  it("a request that names no language does not overwrite the case language with English", async () => {
    const [a, b] = [await member(), await member()];
    await caseIn(b.id, "tr");
    expect((await profile.friendsGetHandler(request("GET", "/api/v1/friends", b.id))).status).toBe(200);
    await send(a.id, { username: b.name });
    await flush();
    expect(sent().filter((x) => x.to === `${b.id}@judge.local`)).toEqual([expect.objectContaining({ lang: "tr" })]);
  });
});

describe("unsubscribe", () => {
  const call = (method: "GET" | "POST", token: string, lang = "en") =>
    unsubscribeRoute[method](new Request(`https://judge.test/unsubscribe/friends?t=${encodeURIComponent(token)}&lang=${lang}`, { method }));

  it("opening the link changes nothing and shows one button that posts", async () => {
    const u = await member();
    const token = unsubscribeToken(u.id)!;
    const res = await call("GET", token);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Turn off friend emails");
    expect(html).toContain('method="post"');
    expect((await getEventSwitches(u.id)).friend_request.email).toBe(true);
  });

  it("the page's button turns off the email of the three friend events only", async () => {
    const u = await member();
    const token = unsubscribeToken(u.id)!;
    const res = await unsubscribeRoute.POST(
      new Request(`https://judge.test/unsubscribe/friends?t=${encodeURIComponent(token)}&lang=en`, { method: "POST", headers: { accept: "text/html" } }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Friend emails are off.");
    const events = await getEventSwitches(u.id);
    expect(events.friend_request.email).toBe(false);
    expect(events.accepted.email).toBe(false);
    expect(events.friend_case.email).toBe(false);
    expect(events.friend_request.push).toBe(true);
    expect(events.verdict.email).toBe(true);
  });

  it("a token of a deleted account writes nothing and still answers ok", async () => {
    const token = unsubscribeToken("acct-gone")!;
    expect((await call("POST", token)).status).toBe(200);
    const rs = await (await getDb()).execute({ sql: "SELECT 1 FROM push_settings WHERE user_id = ?", args: ["acct-gone"] });
    expect(rs.rows).toHaveLength(0);
  });

  it("the mail client's one-click POST works the same", async () => {
    const u = await member();
    expect((await call("POST", unsubscribeToken(u.id)!)).status).toBe(200);
    expect((await getEventSwitches(u.id)).friend_case.email).toBe(false);
  });

  it("a forged or damaged token changes nothing and says so", async () => {
    const u = await member();
    const token = unsubscribeToken(u.id)!;
    for (const bad of ["", "x", `${token}0`, token.replace(/\.[^.]+$/, ".AAAAAAAAAAAAAAAAAAAAAA"), `${Buffer.from("someone-else").toString("base64url")}.${token.split(".")[1]}`]) {
      const res = await call("GET", bad);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("We couldn't turn that off.");
      expect((await call("POST", bad)).status).toBe(400);
    }
    expect((await getEventSwitches(u.id)).friend_request.email).toBe(true);
  });
});

describe("the email itself", () => {
  const url = "https://judge.test/friends/requests";
  const unsubscribeLink = "https://judge.test/unsubscribe/friends?t=abc&lang=en";

  it("never puts a name in the subject, and carries the one-click headers", () => {
    for (const kind of ["friendRequest", "friendCase", "friendAccepted"] as const) {
      const c = friendEmailContent(kind, { displayName: "Alex", username: "alex_1", url, unsubscribeUrl: unsubscribeLink }, "en");
      expect(c.subject).not.toMatch(/alex/i);
      expect(c.text).toContain("Alex (@alex_1)");
      expect(c.html).toContain(unsubscribeLink.replace("&", "&amp;"));
      expect(c.headers).toEqual({ "List-Unsubscribe": `<${unsubscribeLink}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    }
  });

  it("shows only @username when there is no display name", () => {
    const c = friendEmailContent("friendAccepted", { displayName: null, username: "alex_1", url, unsubscribeUrl: unsubscribeLink }, "en");
    expect(c.text.split("\n")[0]).toBe("@alex_1 accepted your friend request on Judge.");
    expect(friendText("en", "friends.code.preview", { displayName: null, username: "alex_1" })).toBe("@alex_1");
    expect(friendText("en", "friends.code.preview", { displayName: "Alex", username: "alex_1" })).toBe("Alex (@alex_1)");
    expect(friendText("en", "friends.code.preview", { displayName: "{username}", username: "alex_1" })).toBe("{username} (@alex_1)");
  });
});

describe("the signed-out friend link", () => {
  const preview = async (code: string) => {
    const { codePreviewHandler } = await import("../lib/friends/preview");
    return codePreviewHandler(request("POST", "/api/v1/friend-link/preview", "", { code }));
  };
  const makeCode = async (id: string) => ((await (await profile.codePostHandler(request("POST", "/api/v1/friends/code", id))).json()) as { code: string }).code;

  it("answers a live code with the name and username and nothing else, with no session", async () => {
    const a = await member("Alex");
    const res = await preview(await makeCode(a.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ username: a.name, displayName: "Alex" });
    const b = await member();
    expect(await (await preview(await makeCode(b.id))).json()).toEqual({ username: b.name, displayName: null });
  });

  it("answers an unknown, replaced or revoked code the same 404", async () => {
    const a = await member();
    const old = await makeCode(a.id);
    await makeCode(a.id);
    const bodies = [];
    for (const code of ["ZZZZ-ZZZZ", "", old]) {
      const res = await preview(code);
      expect(res.status).toBe(404);
      bodies.push(await res.json());
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect((await preview(123 as unknown as string)).status).toBe(400);
  });

  it("every name-showing string has a no-name sibling that holds only the username", () => {
    for (const key of ["friends.code.preview", "friends.link.signInFirst", "email.friendRequest.intro", "email.friendCase.intro", "email.friendAccepted.intro"] as const) {
      for (const lang of ["en"] as const) {
        const noName = friendText(lang, key, { displayName: null, username: "alex_1" });
        expect(noName).toContain("@alex_1");
        expect(noName).not.toMatch(/[{}()]/);
        expect(friendText(lang, key, { displayName: "Alex", username: "alex_1" })).toContain("Alex (@alex_1)");
      }
    }
    expect(friendText("en", "friends.link.signInFirst", { displayName: null, username: "alex_1" })).toBe("Sign in to add @alex_1.");
  });
});
