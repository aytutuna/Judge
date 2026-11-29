import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "judge-friends-migrate-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const db = await getDb();

// The tables as they were before Friends.
await db.batch(
  [
    `CREATE TABLE reports (
      id           TEXT PRIMARY KEY,
      reporter_id  TEXT NOT NULL,
      kind         TEXT NOT NULL CHECK (kind IN ('verdict','side')),
      verdict_id   TEXT,
      case_id      TEXT,
      party        TEXT,
      target_key   TEXT NOT NULL,
      reason       TEXT NOT NULL,
      note         TEXT,
      status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
      resolution   TEXT,
      created_at   TEXT NOT NULL,
      emailed_at   TEXT,
      resolved_at  TEXT,
      UNIQUE (reporter_id, target_key)
    )`,
    "CREATE INDEX reports_target ON reports (target_key)",
    "CREATE INDEX reports_status ON reports (status, created_at)",
    `CREATE TABLE user_blocks (
      id          TEXT PRIMARY KEY,
      blocker_id  TEXT NOT NULL,
      blocked_id  TEXT NOT NULL,
      source      TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      UNIQUE (blocker_id, source, blocked_id)
    )`,
    "INSERT INTO reports (id, reporter_id, kind, verdict_id, target_key, reason, created_at) VALUES ('r1', 'u1', 'verdict', 'v1', 'verdict:v1', 'spam', '2026-11-01T00:00:00.000Z')",
    "INSERT INTO reports (id, reporter_id, kind, case_id, party, target_key, reason, created_at) VALUES ('r2', 'u1', 'side', 'caseidcase01', 'b', 'side:caseidcase01:b', 'hate', '2026-11-02T00:00:00.000Z')",
    "INSERT INTO user_blocks (id, blocker_id, blocked_id, source, created_at) VALUES ('b1', 'u1', 'u2', 'side:caseidcase01:b', '2026-11-02T00:00:00.000Z')",
  ],
  "write",
);

const reportDb = await import("../lib/reports/db");
const blockDb = await import("../lib/blocks/db");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

describe("tables made before Friends", () => {
  it("widens the reports table, keeps its rows and indexes, and takes a person report", async () => {
    await reportDb.ensureReportTables();
    const kept = await db.execute("SELECT id, kind, target_key, reported_user_id FROM reports ORDER BY id");
    expect(kept.rows.map((r) => ({ ...r }))).toEqual([
      { id: "r1", kind: "verdict", target_key: "verdict:v1", reported_user_id: null },
      { id: "r2", kind: "side", target_key: "side:caseidcase01:b", reported_user_id: null },
    ]);
    const added = await reportDb.addReport("u3", { kind: "person", key: "abc" }, "username", null, new Date(), "u2");
    expect(added?.target).toEqual({ kind: "person", key: "abc" });
    expect(added?.reportedUserId).toBe("u2");
    const indexes = await db.execute("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'reports' AND name NOT LIKE 'sqlite_%'");
    expect(indexes.rows.map((r) => String(r.name)).sort()).toEqual(["reports_status", "reports_target"]);
    await expect(db.execute("INSERT INTO reports (id, reporter_id, kind, target_key, reason, created_at) VALUES ('x', 'u', 'other', 'k', 'spam', 'now')")).rejects.toThrow();
  });

  it("leaves the table alone the second time", async () => {
    const before = String((await db.execute("SELECT sql FROM sqlite_master WHERE name = 'reports'")).rows[0].sql);
    const g = globalThis as unknown as { __judgeReportsReady?: unknown };
    g.__judgeReportsReady = undefined;
    await reportDb.ensureReportTables();
    expect(String((await db.execute("SELECT sql FROM sqlite_master WHERE name = 'reports'")).rows[0].sql)).toBe(before);
    expect((await db.execute("SELECT COUNT(*) AS n FROM reports")).rows[0].n).toBe(3);
  });

  it("gives the blocks table a label and leaves old blocks without one", async () => {
    await blockDb.ensureBlockTables();
    const rows = (await db.execute("SELECT id, label FROM user_blocks")).rows.map((r) => ({ ...r }));
    expect(rows).toEqual([{ id: "b1", label: null }]);
    const g = globalThis as unknown as { __judgeBlocksReady?: unknown };
    g.__judgeBlocksReady = undefined;
    await expect(blockDb.ensureBlockTables()).resolves.toBeUndefined();
  });
});
