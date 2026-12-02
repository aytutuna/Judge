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
  it("0004 keeps the push outbox rows and the switches", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "judge-mig-"));
    const db = await migratedDb(dir, 3);
    try {
      const at = "2026-11-01T00:00:00Z";
      await db.execute({
        sql: "INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES ('o1', 'd', 'u', 'verdict', 'r', 'pending', ?, ?, ?)",
        args: [at, at, at],
      });
      await db.execute({ sql: "INSERT INTO push_settings (user_id, answered, updated_at) VALUES ('u', 0, ?)", args: [at] });
      const { migrationFiles } = await import("../scripts/d1-schema");
      await db.executeMultiple(migrationFiles()[3]!.sql);
      const kept = (await db.execute("SELECT id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at FROM push_outbox")).rows;
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({ id: "o1", device_id: "d", user_id: "u", kind: "verdict", ref: "r", status: "pending", next_at: at, expires_at: at, created_at: at });
      const s = (await db.execute("SELECT answered, badge, email_accepted FROM push_settings")).rows[0]!;
      expect([s.answered, s.badge, s.email_accepted]).toEqual([0, 1, 1]);
      await db.execute({
        sql: "INSERT INTO push_outbox (id, device_id, user_id, kind, ref, status, next_at, expires_at, created_at) VALUES ('o2', 'd', 'u', 'accepted', 'r', 'pending', ?, ?, ?)",
        args: [at, at, at],
      });
    } finally {
      db.close();
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }, 30_000);
});
