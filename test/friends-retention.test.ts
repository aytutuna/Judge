import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

/** One test per row of the retention table in the Friends design (6.3), through the daily cleanup. */

vi.mock("@/lib/auth", () => ({
  authConfigured: () => true,
  derivedSecret: (purpose: string) => createHmac("sha256", "test-secret").update(purpose).digest(),
  getAuth: vi.fn(),
}));

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-retention-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const { ensureFriendTables } = await import("../lib/friends/db");
const { ensureCaseTables } = await import("../lib/cases/db");
const { runCleanup } = await import("../lib/cleanup");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const DAY = 24 * 60 * 60_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const rows = async (sql: string, args: (string | number | null)[] = []) => (await (await getDb()).execute({ sql, args })).rows.map((r) => ({ ...r }));
const run = async (sql: string, args: (string | number | null)[] = []) => void (await (await getDb()).execute({ sql, args }));
const ids = async (table: string) => (await rows(`SELECT id FROM ${table} ORDER BY id`)).map((r) => String(r.id));

async function ready() {
  await ensureFriendTables();
  await ensureCaseTables();
}

async function request(id: string, status: string, expires: string, extra: { hidden?: number; decided?: string | null } = {}) {
  await run(
    "INSERT INTO friend_requests (id, from_id, to_id, via, status, hidden, created_at, expires_at, decided_at) VALUES (?, ?, ?, 'search', ?, ?, ?, ?, ?)",
    [id, `from-${id}`, `to-${id}`, status, extra.hidden ?? 0, at(-1), expires, extra.decided ?? null],
  );
}

describe("retention", () => {
  it("keeps a profile and a friendship, whatever their age", async () => {
    await ready();
    await run("INSERT INTO friend_profiles (user_id, username, username_key, key_version, report_key, created_at, updated_at) VALUES ('p1', 'oldname', 'oldname', 1, 'rk', ?, ?)", [at(-900), at(-900)]);
    await run("INSERT INTO friendships (id, user_lo, user_hi, created_at) VALUES ('f1', 'a', 'b', ?)", [at(-900)]);
    await runCleanup(new Date());
    expect(await rows("SELECT 1 FROM friend_profiles WHERE user_id = 'p1'")).toHaveLength(1);
    expect(await rows("SELECT 1 FROM friendships WHERE id = 'f1'")).toHaveLength(1);
  });

  it("drops a username hold when it runs out, keeps a running and a permanent one", async () => {
    await ready();
    await run("INSERT INTO friend_username_holds (username_key, user_id, until) VALUES ('h-over', NULL, ?), ('h-live', NULL, ?), ('h-forever', NULL, NULL)", [at(-1), at(5)]);
    expect((await runCleanup(new Date())).friends).toBeGreaterThanOrEqual(1);
    const left = (await rows("SELECT username_key FROM friend_username_holds ORDER BY username_key")).map((r) => String(r.username_key));
    expect(left).toEqual(["h-forever", "h-live"]);
  });

  it("drops requests that were decided or expired, and keeps the ones still live", async () => {
    await ready();
    await request("accepted", "accepted", at(10));
    await request("declined-over", "declined", at(-1), { decided: at(-5) });
    await request("declined-live", "declined", at(10), { decided: at(-5) });
    await request("pending-over", "pending", at(-1));
    await request("pending-live", "pending", at(10));
    await request("hidden-over", "pending", at(-1), { hidden: 1 });
    await request("hidden-live", "pending", at(10), { hidden: 1 });
    // A declined request the sender cancelled stays until the decline would have expired.
    await request("cancelled-live", "cancelled", at(10), { decided: at(-5) });
    await request("cancelled-over", "cancelled", at(-1), { decided: at(-5) });
    await runCleanup(new Date());
    expect(await ids("friend_requests")).toEqual(["cancelled-live", "declined-live", "hidden-live", "pending-live"]);
  });

  it("drops a leave mark once the 14-day wait has passed", async () => {
    await ready();
    await run("INSERT INTO friend_leaves (user_id, left_at) VALUES ('lv-old', ?), ('lv-new', ?)", [at(-15), at(-13)]);
    await runCleanup(new Date());
    expect((await rows("SELECT user_id FROM friend_leaves")).map((r) => r.user_id)).toEqual(["lv-new"]);
  });

  it("drops a friend code when it expires or is revoked, with its uses, and keeps a live one", async () => {
    await ready();
    const code = (id: string, expires: string, revoked: string | null) =>
      run("INSERT INTO friend_codes (id, owner_id, hash, expires_at, max_uses, uses, revoked_at, created_at) VALUES (?, ?, ?, ?, 10, 1, ?, ?)", [id, `own-${id}`, `hash-${id}`, expires, revoked, at(-1)]);
    await code("c-over", at(-1), null);
    await code("c-revoked", at(5), at(-1));
    await code("c-live", at(5), null);
    for (const id of ["c-over", "c-revoked", "c-live"]) await run("INSERT INTO friend_code_uses (code_id, user_id, created_at) VALUES (?, 'user', ?)", [id, at(-1)]);
    await runCleanup(new Date());
    expect(await ids("friend_codes")).toEqual(["c-live"]);
    expect((await rows("SELECT code_id FROM friend_code_uses")).map((r) => r.code_id)).toEqual(["c-live"]);
  });

  it("drops a delivery 30 days after its case ended, and the case's removal counts too", async () => {
    await ready();
    const mk = async (id: string, status: string, fields: { expires?: string; removed?: string; judged?: string }) => {
      await run(
        `INSERT INTO cases (id, owner_id, status, framework, lang, invite_nonce, invite_hash, sides, expires_at, removed_at, judged_at, created_at, updated_at)
         VALUES (?, 'own', ?, '{}', 'en', 'n', ?, 2, ?, ?, ?, ?, ?)`,
        [id, status, `h-${id}`, fields.expires ?? at(7), fields.removed ?? null, fields.judged ?? null, at(-40), at(-40)],
      );
      await run("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES (?, ?, 'own', 'to', 'pending', 0, ?)", [`d-${id}`, id, at(-40)]);
    };
    await mk("k-judged-old", "judged", { judged: at(-31) });
    await mk("k-judged-new", "judged", { judged: at(-29) });
    await mk("k-expired-old", "expired", { expires: at(-31) });
    await mk("k-removed-old", "awaiting_respondent", { removed: at(-31) });
    await mk("k-waiting", "awaiting_respondent", {});
    expect((await runCleanup(new Date())).deliveries).toBeGreaterThanOrEqual(3);
    expect(await ids("case_deliveries")).toEqual(["d-k-judged-new", "d-k-waiting"]);
  });

  it("keeps a Friends block, which only an unblock or a deletion ends", async () => {
    await ready();
    await run("CREATE TABLE IF NOT EXISTS user_blocks (id TEXT PRIMARY KEY, blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL, label TEXT, friend_id TEXT)");
    await run("INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at, label) VALUES ('b1', 'x', 'y', 'friends', ?, 'name')", [at(-900)]);
    await runCleanup(new Date());
    expect(await rows("SELECT 1 FROM user_blocks WHERE id = 'b1'")).toHaveLength(1);
  });
});
