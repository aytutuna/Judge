import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/** A database made before accepted, failed, email switches and the badge: ensurePushTables brings it up to date and keeps its rows. */

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-migrate-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const client = await getDb();
await client.batch(
  [
    `CREATE TABLE push_settings (
      user_id TEXT PRIMARY KEY, answered INTEGER NOT NULL DEFAULT 1, verdict INTEGER NOT NULL DEFAULT 1,
      friend_request INTEGER NOT NULL DEFAULT 1, friend_case INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL)`,
    `CREATE TABLE push_outbox (
      id TEXT PRIMARY KEY, device_id TEXT NOT NULL, user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('answered','verdict','friend_request','friend_case')),
      ref TEXT NOT NULL, actor_id TEXT, status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','dropped','failed')),
      reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, locked_until TEXT, expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL, done_at TEXT, UNIQUE (device_id, kind, ref))`,
    "CREATE INDEX push_outbox_due ON push_outbox (next_at) WHERE status IN ('pending','sending')",
    "INSERT INTO push_settings (user_id, verdict, updated_at) VALUES ('u1', 0, 'then')",
    "INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES ('o1', 'd1', 'u1', 'verdict', 'r1', 'pending', 'a', 'b', 'c')",
  ],
  "write",
);
const db = await import("../lib/push/db");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const rows = async (sql: string) => (await client.execute(sql)).rows.map((r) => ({ ...r }));

describe("ensurePushTables on an older database", () => {
  it("adds the new switch columns and keeps the old values", async () => {
    await db.ensurePushTables();
    const [row] = await rows("SELECT * FROM push_settings WHERE user_id = 'u1'");
    expect(row).toMatchObject({ verdict: 0, answered: 1, failed: 1, accepted: 1, email_verdict: 1, email_failed: 1, email_friend_case: 1, badge: 1, updated_at: "then" });
    expect(await db.getEventSwitches("u1")).toMatchObject({ verdict: { push: false, email: true }, failed: { push: true, email: true } });
  });

  it("lets the outbox take the new kinds, keeps its rows and indexes, and is safe to run twice", async () => {
    await db.ensurePushTables();
    await client.execute("INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES ('o2', 'd1', 'u1', 'accepted', 'r2', 'pending', 'a', 'b', 'c')");
    await client.execute("INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES ('o3', 'd1', 'u1', 'failed', 'r3', 'pending', 'a', 'b', 'c')");
    expect((await rows("SELECT id FROM push_outbox ORDER BY id")).map((r) => r.id)).toEqual(["o1", "o2", "o3"]);
    const names = (await rows("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'push_outbox'")).map((r) => String(r.name));
    expect(names).toEqual(expect.arrayContaining(["push_outbox_due", "push_outbox_done"]));
    expect(await rows("SELECT name FROM sqlite_master WHERE name = 'push_outbox_old'")).toEqual([]);
  });
});
