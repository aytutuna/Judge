import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "judge-deliveries-migrate-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const db = await getDb();

// The table before 'withdrawn' joined its status CHECK.
await db.batch(
  [
    `CREATE TABLE case_deliveries (
      id         TEXT PRIMARY KEY,
      case_id    TEXT NOT NULL,
      from_id    TEXT NOT NULL,
      to_id      TEXT NOT NULL,
      status     TEXT NOT NULL CHECK (status IN ('pending','declined')),
      hidden     INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      decided_at TEXT,
      UNIQUE (case_id, to_id)
    )`,
    "CREATE INDEX case_deliveries_to ON case_deliveries (to_id, status)",
    "CREATE INDEX case_deliveries_from ON case_deliveries (from_id, case_id)",
    "INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at) VALUES ('d1', 'c1', 'u1', 'u2', 'pending', 0, '2026-11-01T00:00:00.000Z')",
    "INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, hidden, created_at, decided_at) VALUES ('d2', 'c1', 'u1', 'u3', 'declined', 0, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z')",
  ],
  "write",
);

const friendDb = await import("../lib/friends/db");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

describe("a deliveries table made before withdrawn", () => {
  it("takes the new status, keeps its rows and indexes, and is left alone the second time", async () => {
    await friendDb.ensureFriendTables();
    const kept = await db.execute("SELECT id, status, decided_at FROM case_deliveries ORDER BY id");
    expect(kept.rows.map((r) => ({ ...r }))).toEqual([
      { id: "d1", status: "pending", decided_at: null },
      { id: "d2", status: "declined", decided_at: "2026-11-02T00:00:00.000Z" },
    ]);
    await db.execute("UPDATE case_deliveries SET status = 'withdrawn' WHERE id = 'd2'");
    await expect(db.execute("UPDATE case_deliveries SET status = 'other' WHERE id = 'd1'")).rejects.toThrow();
    await expect(db.execute("INSERT INTO case_deliveries (id, case_id, from_id, to_id, status, created_at) VALUES ('d3', 'c1', 'u1', 'u2', 'pending', 'now')")).rejects.toThrow();
    const indexes = await db.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'case_deliveries' AND name NOT LIKE 'sqlite_%'");
    expect(indexes.rows.map((r) => String(r.name)).sort()).toEqual(["case_deliveries_from", "case_deliveries_to"]);

    const before = String((await db.execute("SELECT sql FROM sqlite_master WHERE name = 'case_deliveries'")).rows[0].sql);
    (globalThis as unknown as { __judgeFriendsReady?: unknown }).__judgeFriendsReady = undefined;
    await friendDb.ensureFriendTables();
    expect(String((await db.execute("SELECT sql FROM sqlite_master WHERE name = 'case_deliveries'")).rows[0].sql)).toBe(before);
  });
});
