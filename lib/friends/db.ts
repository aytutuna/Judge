/**
 * Friends storage: profiles (the username is the only thing another person
 * sees), the holds that keep an old username away from everyone for a while,
 * and friend codes. Ids are random and opaque; no foreign keys, as elsewhere.
 * Server only.
 */

import { randomBytes } from "node:crypto";
import type { InStatement } from "@libsql/client";
import type { Db } from "@/lib/d1";
import { getDb, schemaManaged } from "@/lib/db";
import { rebuildTable } from "@/lib/db-rebuild";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { CODE_NO_EXPIRY, DAY_MS, DECLINE_COOLDOWN_HOURS, HOLD_DAYS, NAME_WAIT_DAYS } from "./constants";
import { KEY_VERSION, lookalikeKey } from "./username";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS friend_profiles (
    user_id             TEXT PRIMARY KEY,
    username            TEXT NOT NULL,
    username_key        TEXT NOT NULL,
    display_name        TEXT,
    lang                TEXT,
    key_version         INTEGER NOT NULL,
    report_key          TEXT NOT NULL,
    username_changed_at TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS friend_profiles_key ON friend_profiles (username_key)",
  `CREATE TABLE IF NOT EXISTS friend_username_holds (
    username_key TEXT PRIMARY KEY,
    user_id      TEXT,
    until        TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS friend_holds_until ON friend_username_holds (until)",
  `CREATE TABLE IF NOT EXISTS friend_leaves (
    user_id TEXT PRIMARY KEY,
    left_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS friend_codes (
    id         TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL,
    hash       TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    max_uses   INTEGER NOT NULL,
    uses       INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS friend_codes_hash ON friend_codes (hash)",
  "CREATE UNIQUE INDEX IF NOT EXISTS friend_codes_live ON friend_codes (owner_id) WHERE revoked_at IS NULL",
  `CREATE TABLE IF NOT EXISTS friend_requests (
    id         TEXT PRIMARY KEY,
    from_id    TEXT NOT NULL,
    to_id      TEXT NOT NULL,
    via        TEXT NOT NULL CHECK (via IN ('search','code')),
    status     TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled')),
    hidden     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    decided_at TEXT
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_live ON friend_requests (from_id, to_id) WHERE status IN ('pending','declined')",
  "CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests (to_id, status)",
  "CREATE INDEX IF NOT EXISTS friend_requests_from ON friend_requests (from_id, status)",
  `CREATE TABLE IF NOT EXISTS friendships (
    id         TEXT PRIMARY KEY,
    user_lo    TEXT NOT NULL,
    user_hi    TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_lo, user_hi)
  )`,
  "CREATE INDEX IF NOT EXISTS friendships_hi ON friendships (user_hi)",
  `CREATE TABLE IF NOT EXISTS case_deliveries (
    id         TEXT PRIMARY KEY,
    case_id    TEXT NOT NULL,
    from_id    TEXT NOT NULL,
    to_id      TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('pending','declined','withdrawn')),
    hidden     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    UNIQUE (case_id, to_id)
  )`,
  "CREATE INDEX IF NOT EXISTS case_deliveries_to ON case_deliveries (to_id, status)",
  "CREATE INDEX IF NOT EXISTS case_deliveries_from ON case_deliveries (from_id, case_id)",
];

const globalForFriends = globalThis as unknown as { __judgeFriendsReady?: { client: Db; ready: Promise<void> } };

export async function ensureFriendTables(): Promise<void> {
  if (schemaManaged()) return;
  const client = await getDb();
  const cached = globalForFriends.__judgeFriendsReady;
  if (cached?.client === client) return cached.ready;
  const ready = client
    .batch(SCHEMA, "write")
    // A table made before 'withdrawn' joined the status CHECK is rebuilt. On D1 that is a migration instead.
    .then(async () => {
      // A profile table made before display names has no column. On D1 this is a migration instead.
      const cols = await client.execute("PRAGMA table_info(friend_profiles)");
      if (!cols.rows.some((c) => c.name === "display_name")) {
        await client.execute("ALTER TABLE friend_profiles ADD COLUMN display_name TEXT").catch((e: unknown) => {
          if (!/duplicate column/i.test(String(e))) throw e;
        });
      }
      if (!cols.rows.some((c) => c.name === "lang")) {
        await client.execute("ALTER TABLE friend_profiles ADD COLUMN lang TEXT").catch((e: unknown) => {
          if (!/duplicate column/i.test(String(e))) throw e;
        });
      }
      // A declined request from before declines vanished is a day-long mark now, and a longer old mark is cut to a day.
      await client.execute({
        sql: `UPDATE friend_requests SET status = 'cancelled',
                expires_at = min(expires_at, strftime('%Y-%m-%dT%H:%M:%fZ', decided_at, '+' || ? || ' hours'))
              WHERE status IN ('declined','cancelled') AND decided_at IS NOT NULL
                AND (status = 'declined' OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', decided_at, '+' || ? || ' hours'))`,
        args: [DECLINE_COOLDOWN_HOURS, DECLINE_COOLDOWN_HOURS],
      });
      // Friend codes stopped counting redemptions; the old table held account ids, so it goes.
      await client.execute("DROP TABLE IF EXISTS friend_code_uses");
      // A code made under the old 7-day, 10-use promise is revoked instead of turning permanent; its owner makes a new one.
      await client.execute({ sql: "UPDATE friend_codes SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at <> ?", args: [new Date().toISOString(), CODE_NO_EXPIRY] });
      await rebuildTable(client, "case_deliveries", /status\s+IN\s*\(\s*'pending'\s*,\s*'declined'\s*\)/i, "status IN ('pending','declined','withdrawn')");
    })
    .catch((e: unknown) => {
      globalForFriends.__judgeFriendsReady = undefined;
      throw e;
    });
  globalForFriends.__judgeFriendsReady = { client, ready };
  return ready;
}

export type Profile = {
  userId: string;
  username: string;
  displayName: string | null;
  key: string;
  reportKey: string;
  changedAt: string | null;
  createdAt: string;
};

export function mapProfile(r: Record<string, unknown>): Profile {
  return {
    userId: String(r.user_id),
    username: String(r.username),
    displayName: r.display_name == null ? null : String(r.display_name),
    key: String(r.username_key),
    reportKey: String(r.report_key),
    changedAt: r.username_changed_at == null ? null : String(r.username_changed_at),
    createdAt: String(r.created_at),
  };
}

export async function getProfile(userId: string): Promise<Profile | null> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({ sql: "SELECT * FROM friend_profiles WHERE user_id = ?", args: [userId] });
  return rs.rows[0] ? mapProfile(rs.rows[0]) : null;
}

/** Keeps the language of the person's latest request on the profile, for the emails sent to them. */
export async function touchLang(userId: string, lang: string): Promise<void> {
  await ensureFriendTables();
  await (await getDb()).execute({ sql: "UPDATE friend_profiles SET lang = ? WHERE user_id = ? AND (lang IS NULL OR lang <> ?)", args: [lang, userId, lang] });
}

/** Sets or clears (null) the display name of an existing profile; null when there is no profile. */
export async function saveDisplayName(userId: string, value: string | null, now: Date = new Date()): Promise<Profile | null> {
  await ensureFriendTables();
  await entitlementWriteBatch([
    { sql: "UPDATE friend_profiles SET display_name = ?, updated_at = ? WHERE user_id = ?", args: [value, now.toISOString(), userId] },
  ]);
  return getProfile(userId);
}

/** The account whose folded username is exactly `name`. */
export async function profileByUsername(name: string): Promise<Profile | null> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({ sql: "SELECT * FROM friend_profiles WHERE username_key = ? AND username = ?", args: [lookalikeKey(name), name] });
  return rs.rows[0] ? mapProfile(rs.rows[0]) : null;
}

/** When the username may be changed again, or null when it may be now. */
export function canChangeAt(profile: Profile, now: Date): string | null {
  if (!profile.changedAt) return null;
  const at = new Date(profile.changedAt).getTime() + NAME_WAIT_DAYS * DAY_MS;
  return at > now.getTime() ? new Date(at).toISOString() : null;
}

const activeHold = "(until IS NULL OR until > ?)";

/** Whether the key is in use by another account or on hold. */
export async function keyUnavailable(key: string, userId: string, now: Date): Promise<boolean> {
  await ensureFriendTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: `SELECT EXISTS (SELECT 1 FROM friend_profiles WHERE username_key = ? AND user_id <> ?)
            OR EXISTS (SELECT 1 FROM friend_username_holds WHERE username_key = ? AND ${activeHold}) AS taken`,
    args: [key, userId, key, now.toISOString()],
  });
  return Number(rs.rows[0]?.taken) === 1;
}

/** Hold a key for HOLD_DAYS from `nowIso`; a permanent hold stays permanent. */
function holdStatement(key: string, userId: string | null, nowIso: string, guard?: { sql: string; args: string[] }): InStatement {
  const until = new Date(new Date(nowIso).getTime() + HOLD_DAYS * DAY_MS).toISOString();
  return {
    sql: `INSERT INTO friend_username_holds (username_key, user_id, until) SELECT ?, ?, ? WHERE ${guard?.sql ?? "1"}
          ON CONFLICT (username_key) DO UPDATE SET user_id = excluded.user_id,
            until = CASE WHEN friend_username_holds.until IS NULL THEN NULL ELSE max(friend_username_holds.until, excluded.until) END`,
    args: [key, userId, until, ...(guard?.args ?? [])],
  };
}

export type SaveResult =
  | { ok: true; profile: Profile }
  | { ok: false; code: "username_taken" }
  | { ok: false; code: "username_wait"; retryAfterSec: number };

export const isUnique = (e: unknown) => /UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e));

/** When an account that left may join again, or null when it may now. */
export async function canJoinAt(userId: string, now: Date): Promise<string | null> {
  const left = await leftAt(userId);
  if (!left) return null;
  const until = new Date(left).getTime() + NAME_WAIT_DAYS * DAY_MS;
  return until > now.getTime() ? new Date(until).toISOString() : null;
}

/**
 * Daily cleanup (6.3 of the design): requests past their expiry, leave marks
 * past the rename wait, username holds that ran out, and revoked friend
 * codes. Deliveries are pruned in
 * deliveries.ts, since they depend on the case. Returns the rows dropped.
 */
export async function pruneFriends(now: Date): Promise<number> {
  await ensureFriendTables();
  const db = await getDb();
  const nowIso = now.toISOString();
  const [requests, leaves, holds] = await Promise.all([
    db.execute({ sql: "DELETE FROM friend_requests WHERE expires_at <= ? OR status = 'accepted'", args: [nowIso] }),
    db.execute({ sql: "DELETE FROM friend_leaves WHERE left_at <= ?", args: [new Date(now.getTime() - NAME_WAIT_DAYS * DAY_MS).toISOString()] }),
    db.execute({ sql: "DELETE FROM friend_username_holds WHERE until IS NOT NULL AND until <= ?", args: [nowIso] }),
  ]);
  const codes = await db.execute("DELETE FROM friend_codes WHERE revoked_at IS NOT NULL");
  return requests.rowsAffected + leaves.rowsAffected + holds.rowsAffected + codes.rowsAffected;
}

/** When the account last left Friends, kept so leaving and rejoining does not skip the wait. */
export async function leftAt(userId: string): Promise<string | null> {
  await ensureFriendTables();
  const left = await (await getDb()).execute({ sql: "SELECT left_at FROM friend_leaves WHERE user_id = ?", args: [userId] });
  return left.rows[0] ? String(left.rows[0].left_at) : null;
}

/**
 * Creates the profile or changes its username. The first choice is free; a
 * change waits NAME_WAIT_DAYS after the last one, and the old name goes on
 * hold for nobody, its owner included. Settled in one batch, so two requests
 * for the same name have one winner.
 */
export async function saveUsername(userId: string, name: string, key: string, now: Date = new Date()): Promise<SaveResult> {
  await ensureFriendTables();
  const cur = await getProfile(userId);
  if (cur?.username === name) return { ok: true, profile: cur };
  let at: string | null = null;
  if (cur) at = canChangeAt(cur, now);
  else {
    // Leaving counts as a change, so leaving and rejoining does not skip the wait.
    at = await canJoinAt(userId, now);
  }
  if (at) return { ok: false, code: "username_wait", retryAfterSec: Math.max(1, Math.ceil((new Date(at).getTime() - now.getTime()) / 1000)) };
  if (key !== cur?.key && (await keyUnavailable(key, userId, now))) return { ok: false, code: "username_taken" };
  const nowIso = now.toISOString();
  const noHold = { sql: `NOT EXISTS (SELECT 1 FROM friend_username_holds WHERE username_key = ? AND ${activeHold})`, args: [key, nowIso] };
  try {
    if (!cur) {
      const [done] = await entitlementWriteBatch([
        {
          sql: `INSERT INTO friend_profiles (user_id, username, username_key, key_version, report_key, username_changed_at, created_at, updated_at)
                SELECT ?, ?, ?, ?, ?, NULL, ?, ? WHERE ${noHold.sql} AND NOT EXISTS (SELECT 1 FROM friend_profiles WHERE user_id = ?)`,
          args: [userId, name, key, KEY_VERSION, randomBytes(12).toString("base64url"), nowIso, nowIso, ...noHold.args, userId],
        },
      ]);
      if (done.rowsAffected === 0) return { ok: false, code: "username_taken" };
    } else {
      const sameKey = key === cur.key;
      const [done] = await entitlementWriteBatch([
        {
          sql: `UPDATE friend_profiles SET username = ?, username_key = ?, key_version = ?, username_changed_at = ?, updated_at = ?
                WHERE user_id = ? AND username_key = ? AND username_changed_at IS ?${sameKey ? "" : ` AND ${noHold.sql}`}`,
          args: [name, key, KEY_VERSION, nowIso, nowIso, userId, cur.key, cur.changedAt, ...(sameKey ? [] : noHold.args)],
        },
        ...(sameKey
          ? []
          : [
              holdStatement(cur.key, userId, nowIso, {
                sql: "EXISTS (SELECT 1 FROM friend_profiles WHERE user_id = ? AND username_key = ? AND updated_at = ?)",
                args: [userId, key, nowIso],
              }),
            ]),
      ]);
      if (done.rowsAffected === 0) return { ok: false, code: "username_taken" };
    }
  } catch (e) {
    if (isUnique(e)) return { ok: false, code: "username_taken" };
    throw e;
  }
  return { ok: true, profile: (await getProfile(userId))! };
}

/**
 * What leaving Friends and every account deletion remove: the profile (its
 * key held for HOLD_DAYS with no account behind it), the friend code, and its
 * requests and friendships and case deliveries.
 */
function leaveStatements(userId: string, nowIso: string): InStatement[] {
  const until = new Date(new Date(nowIso).getTime() + HOLD_DAYS * DAY_MS).toISOString();
  return [
    {
      sql: `INSERT INTO friend_username_holds (username_key, user_id, until) SELECT username_key, NULL, ? FROM friend_profiles WHERE user_id = ?
            ON CONFLICT (username_key) DO UPDATE SET user_id = NULL,
              until = CASE WHEN friend_username_holds.until IS NULL THEN NULL ELSE max(friend_username_holds.until, excluded.until) END`,
      args: [until, userId],
    },
    { sql: "UPDATE friend_username_holds SET user_id = NULL WHERE user_id = ?", args: [userId] },
    { sql: "DELETE FROM friend_profiles WHERE user_id = ?", args: [userId] },
    { sql: "DELETE FROM friend_codes WHERE owner_id = ?", args: [userId] },
    { sql: "DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?", args: [userId, userId] },
    { sql: "DELETE FROM friendships WHERE user_lo = ? OR user_hi = ?", args: [userId, userId] },
    { sql: "DELETE FROM case_deliveries WHERE from_id = ? OR to_id = ?", args: [userId, userId] },
  ];
}

/** Drops every delivery between two accounts, in either direction (unfriend and block). */
export function deliveriesBetween(a: string, b: string): InStatement {
  return { sql: "DELETE FROM case_deliveries WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)", args: [a, b, b, a] };
}

/** Everything account removal takes, the leave time included. */
export function deleteFriendsStatements(userId: string, nowIso: string): InStatement[] {
  return [...leaveStatements(userId, nowIso), { sql: "DELETE FROM friend_leaves WHERE user_id = ?", args: [userId] }];
}

export async function leaveFriends(userId: string, now: Date = new Date()): Promise<void> {
  await ensureFriendTables();
  const nowIso = now.toISOString();
  const had = (await getProfile(userId)) !== null;
  await entitlementWriteBatch([
    ...leaveStatements(userId, nowIso),
    // Only a profile that existed starts the wait, and a second leave never clears it.
    {
      sql: "INSERT INTO friend_leaves (user_id, left_at) SELECT ?, ? WHERE ? ON CONFLICT (user_id) DO UPDATE SET left_at = excluded.left_at",
      args: [userId, nowIso, had ? 1 : 0],
    },
  ]);
}
