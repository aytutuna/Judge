/**
 * The D1 schema is the numbered files in migrations/. This script makes the
 * schema the ensure steps the Node server runs at startup (and Better Auth's
 * own migrations) build on a fresh SQLite file, applies the migrations to
 * another, and compares the two.
 *
 *   npx tsx scripts/d1-schema.ts          print the ensure code's schema (the reference for a new migration)
 *   npx tsx scripts/d1-schema.ts --check  fail when the migrations and the ensure code have drifted apart
 *
 * A schema change then needs a new numbered migration; the check (and
 * test/d1-schema.test.ts) tells you when they disagree. Tables are compared
 * by their sorted column and constraint definitions, since ALTER TABLE
 * appends columns where a fresh CREATE TABLE puts them.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";

const MIGRATIONS = path.join(__dirname, "../migrations");

/** The schema the ensure code makes: name and statement, tables first. */
async function ensuredSchema(): Promise<{ name: string; sql: string }[]> {
  const dir = mkdtempSync(path.join(tmpdir(), "judge-schema-"));
  process.env.DATABASE_URL = `file:${path.join(dir, "schema.db").replaceAll("\\", "/")}`;
  process.env.BETTER_AUTH_SECRET = randomBytes(24).toString("hex");
  process.env.RESEND_API_KEY = "re_schema";
  try {
    const [
      { getDb },
      { authReady },
      { ensureAnalyticsTables },
      { ensureVerdictJobTables },
      { ensureSignInTokenTables },
      { ensureCaseTables },
      { ensureFriendTables },
      { ensureBlockTables },
      { ensureReportTables },
      { ensurePushTables },
      { ensureParentTables },
      { ensureFeedbackTables },
      { createHandoff },
    ] = await Promise.all([
      import("../lib/db"),
      import("../lib/auth"),
      import("../lib/analytics/db"),
      import("../lib/verdict-jobs"),
      import("../lib/signin-tokens"),
      import("../lib/cases/db"),
      import("../lib/friends/db"),
      import("../lib/blocks/db"),
      import("../lib/reports/db"),
      import("../lib/push/db"),
      import("../lib/parent-consent"),
      import("../lib/feedback/db"),
      import("../lib/apple-handoff"),
    ]);
    await authReady();
    await Promise.all([ensureAnalyticsTables(), ensureVerdictJobTables(), ensureSignInTokenTables()]);
    await ensureCaseTables();
    await ensureFeedbackTables();
    await ensureParentTables();
    await ensureFriendTables();
    await ensureBlockTables();
    await ensureReportTables();
    await ensurePushTables();
    // apple_handoffs has no ensure function of its own; the first call makes it.
    await createHandoff("schema", "schema");
    const db = await getDb();
    const rs = await db.execute(
      `SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite!_%' ESCAPE '!'
       ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name`,
    );
    return rs.rows.map((r) => ({ name: String(r.name), sql: String(r.sql) }));
  } finally {
    // The open database file cannot be removed on Windows.
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

/** The ensure code's schema as statements, one per entry, for writing a new migration. */
export async function currentSchema(): Promise<string> {
  return (await ensuredSchema()).map((r) => `${r.sql};\n`).join("\n");
}

/** The migration files in order. */
export function migrationFiles(): { name: string; sql: string }[] {
  return readdirSync(MIGRATIONS)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
    .map((name) => ({ name, sql: readFileSync(path.join(MIGRATIONS, name), "utf8").replace(/\r\n/g, "\n") }));
}

/** Applies the first `count` migrations (all by default) to an empty database. */
export async function migratedDb(dir: string, count?: number) {
  const db = createClient({ url: `file:${path.join(dir, "migrated.db").replaceAll("\\", "/")}` });
  for (const m of migrationFiles().slice(0, count)) await db.executeMultiple(m.sql);
  return db;
}

type Db = Awaited<ReturnType<typeof migratedDb>>;

async function dump(db: Db): Promise<Map<string, string>> {
  const rs = await db.execute(
    "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite!_%' ESCAPE '!'",
  );
  return new Map(rs.rows.map((r) => [String(r.name), String(r.sql)]));
}

const squash = (sql: string) => sql.replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").trim().toLowerCase();

/** A table's definitions (columns, CHECKs, keys) sorted, so column order does not matter. */
function tableParts(sql: string): string[] {
  const body = sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(")"));
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(body.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(body.slice(from));
  return parts.map(squash).sort();
}

const canonical = (sql: string) => (/^\s*create table/i.test(sql) ? tableParts(sql).join("|") : squash(sql));

/** What differs between the migrated database and the ensure code's, one line each. */
export async function schemaDrift(): Promise<string[]> {
  const dir = mkdtempSync(path.join(tmpdir(), "judge-migrated-"));
  try {
    const want = new Map((await ensuredSchema()).map((r) => [r.name, r.sql]));
    const migrated = await migratedDb(dir);
    const have = await dump(migrated);
    migrated.close();
    const out: string[] = [];
    for (const [name, sql] of want) {
      const got = have.get(name);
      if (got === undefined) out.push(`missing from the migrations: ${name}`);
      else if (canonical(got) !== canonical(sql)) out.push(`differs: ${name}`);
    }
    for (const name of have.keys()) if (!want.has(name)) out.push(`only in the migrations: ${name}`);
    return out;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--check")) {
    const drift = await schemaDrift();
    if (drift.length) {
      console.error(`migrations/ and the ensure code disagree:\n${drift.join("\n")}`);
      process.exit(1);
    }
    return;
  }
  process.stdout.write(await currentSchema());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  void main().then(() => process.exit(0));
}
