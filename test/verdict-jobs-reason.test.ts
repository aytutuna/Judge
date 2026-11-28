import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "verdict-jobs-reason-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replaceAll("\\", "/")}`;

const { getDb } = await import("../lib/db");
const jobs = await import("../lib/verdict-jobs");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

describe("verdict_jobs.error_reason", () => {
  it("is added to a table made before it existed, keeping its rows", async () => {
    const db = await getDb();
    await db.execute(`CREATE TABLE verdict_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('free','premium')),
      status TEXT NOT NULL CHECK (status IN ('judging','ready','failed')),
      error_code TEXT CHECK (error_code IN ('quota','unavailable','refused')),
      reservation_id TEXT, owner_user_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    await db.execute("INSERT INTO verdict_jobs VALUES ('old-1', 'premium', 'failed', 'quota', NULL, NULL, 't', 't')");
    await jobs.ensureVerdictJobTables();
    await jobs.ensureVerdictJobTables();
    const old = await jobs.getVerdictJob("old-1");
    expect(old).toMatchObject({ status: "failed", errorCode: "quota", errorReason: null });
  });

  it("is stored with a failure, and only 'support' is allowed", async () => {
    await jobs.createVerdictJob({ id: "j-1", kind: "premium" });
    expect(await jobs.failVerdictJob("j-1", "refused", null, new Date(), "support")).toBe(true);
    expect(await jobs.getVerdictJob("j-1")).toMatchObject({ errorCode: "refused", errorReason: "support" });

    await jobs.createVerdictJob({ id: "j-2", kind: "premium" });
    await jobs.failVerdictJob("j-2", "refused", null);
    expect(await jobs.getVerdictJob("j-2")).toMatchObject({ errorCode: "refused", errorReason: null });

    const db = await getDb();
    await expect(db.execute("UPDATE verdict_jobs SET error_reason = 'other' WHERE id = 'j-2'")).rejects.toThrow(/CHECK/i);
  });
});
