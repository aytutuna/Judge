import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { migratedDb, schemaDrift } from "../scripts/d1-schema";

describe("D1 migrations", () => {
  it("together make what the ensure code makes (see scripts/d1-schema.ts)", async () => {
    expect(await schemaDrift()).toEqual([]);
  }, 60_000);

  it("0002 gives earlier owned jobs a private id and leaves ownerless ones without", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "judge-mig-"));
    const db = await migratedDb(dir, 1);
    try {
      const at = "2026-11-01T00:00:00Z";
      for (const [id, owner] of [["a", "u1"], ["b", null], ["c", "u2"]] as const) {
        await db.execute({
          sql: "INSERT INTO verdict_jobs (id, kind, status, owner_user_id, created_at, updated_at) VALUES (?, 'free', 'ready', ?, ?, ?)",
          args: [id, owner, at, at],
        });
      }
      const { migrationFiles } = await import("../scripts/d1-schema");
      await db.executeMultiple(migrationFiles()[1]!.sql);
      const rs = await db.execute("SELECT id, private_id FROM verdict_jobs ORDER BY id");
      const ids = rs.rows.map((r) => r.private_id as string | null);
      expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
      expect(ids[1]).toBeNull();
      expect(ids[2]).toMatch(/^[0-9a-f]{32}$/);
      expect(ids[0]).not.toBe(ids[2]);
    } finally {
      db.close();
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }, 30_000);
});
