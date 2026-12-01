/**
 * Push storage: device tokens, the four switches and the outbox. Ids are
 * random and opaque; no foreign keys, as elsewhere. The token is never
 * returned by a route, logged or exported. Server only.
 */

import { randomBytes } from "node:crypto";
import type { InStatement } from "@libsql/client";
import type { Db } from "@/lib/d1";
import { getDb, schemaManaged } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";

const DAY_MS = 24 * 60 * 60_000;

export const MAX_DEVICES = 10;
export const IDLE_DEVICE_DAYS = 90;
export const OUTBOX_KEEP_DAYS = 7;

export const SWITCHES = ["answered", "verdict", "friend_request", "friend_case"] as const;
export type Switch = (typeof SWITCHES)[number];
export type Switches = Record<Switch, boolean>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_devices (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    platform    TEXT NOT NULL CHECK (platform IN ('ios','android')),
    apns_host   TEXT NOT NULL DEFAULT 'production' CHECK (apns_host IN ('production','sandbox')),
    token       TEXT NOT NULL,
    device_id   TEXT NOT NULL,
    session_id  TEXT,
    app_version TEXT,
    locale      TEXT NOT NULL,
    failures    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    last_ok_at  TEXT,
    UNIQUE (platform, token)
  )`,
  "CREATE INDEX IF NOT EXISTS push_devices_user ON push_devices (user_id)",
  "CREATE INDEX IF NOT EXISTS push_devices_session ON push_devices (session_id) WHERE session_id IS NOT NULL",
  `CREATE TABLE IF NOT EXISTS push_settings (
    user_id        TEXT PRIMARY KEY,
    answered       INTEGER NOT NULL DEFAULT 1,
    verdict        INTEGER NOT NULL DEFAULT 1,
    friend_request INTEGER NOT NULL DEFAULT 1,
    friend_case    INTEGER NOT NULL DEFAULT 1,
    updated_at     TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS push_outbox (
    id           TEXT PRIMARY KEY,
    device_id    TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('answered','verdict','friend_request','friend_case')),
    ref          TEXT NOT NULL,
    actor_id     TEXT,
    status       TEXT NOT NULL CHECK (status IN ('pending','sending','sent','dropped','failed')),
    reason       TEXT,
    attempts     INTEGER NOT NULL DEFAULT 0,
    next_at      TEXT NOT NULL,
    locked_until TEXT,
    expires_at   TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    done_at      TEXT,
    UNIQUE (device_id, kind, ref)
  )`,
  "CREATE INDEX IF NOT EXISTS push_outbox_due ON push_outbox (next_at) WHERE status IN ('pending','sending')",
  "CREATE INDEX IF NOT EXISTS push_outbox_done ON push_outbox (done_at) WHERE done_at IS NOT NULL",
  `CREATE TABLE IF NOT EXISTS push_state (
    name      TEXT PRIMARY KEY,
    value     TEXT NOT NULL,
    issued_at TEXT NOT NULL
  )`,
];

const globalForPush = globalThis as unknown as { __judgePushReady?: { client: Db; ready: Promise<void> } };

export async function ensurePushTables(): Promise<void> {
  if (schemaManaged()) return;
  const client = await getDb();
  const cached = globalForPush.__judgePushReady;
  if (cached?.client === client) return cached.ready;
  const ready = client.batch(SCHEMA, "write").then(
    () => undefined,
    (e: unknown) => {
      globalForPush.__judgePushReady = undefined;
      throw e;
    },
  );
  globalForPush.__judgePushReady = { client, ready };
  return ready;
}

const newId = () => randomBytes(9).toString("base64url");

export type DeviceInput = {
  platform: "ios" | "android";
  token: string;
  appVersion: string;
  locale: string;
};

/** The account's devices that a registration of (platform, token) from `deviceId` replaces. */
const REPLACED = `(platform = ?1 AND token = ?2 AND user_id <> ?3) OR (user_id = ?3 AND device_id = ?4 AND NOT (platform = ?1 AND token = ?2))`;

/** The devices past the cap: everything but the newest MAX_DEVICES of the account. */
const OVER_CAP = `user_id = ?1 AND id NOT IN (SELECT id FROM push_devices WHERE user_id = ?1 ORDER BY updated_at DESC, created_at DESC, id LIMIT ${MAX_DEVICES})`;

/**
 * Registers a token for the account, in one batch. A token that belonged to
 * another account (the phone changed hands) or a device that came back with
 * a new token loses its old row and that row's outbox, and gets a row with a
 * new id, so a queued push can never reach the next person. The same token
 * from the same account only refreshes its row.
 */
export async function registerDevice(userId: string, sessionId: string, deviceId: string, input: DeviceInput, now: Date = new Date()): Promise<void> {
  await ensurePushTables();
  const nowIso = now.toISOString();
  const replaced = [input.platform, input.token, userId, deviceId];
  await entitlementWriteBatch([
    { sql: `DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE ${REPLACED})`, args: replaced },
    { sql: `DELETE FROM push_devices WHERE ${REPLACED}`, args: replaced },
    {
      sql: `INSERT INTO push_devices (id, user_id, platform, token, device_id, session_id, app_version, locale, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (platform, token) DO UPDATE SET device_id = excluded.device_id, session_id = excluded.session_id,
              app_version = excluded.app_version, locale = excluded.locale, failures = 0, updated_at = excluded.updated_at
            WHERE push_devices.user_id = excluded.user_id`,
      args: [newId(), userId, input.platform, input.token, deviceId, sessionId, input.appVersion, input.locale, nowIso, nowIso],
    },
    { sql: `DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE ${OVER_CAP})`, args: [userId] },
    { sql: `DELETE FROM push_devices WHERE ${OVER_CAP}`, args: [userId] },
  ]);
}

/** Removes the device behind `deviceId` (or the one holding `token`) with its outbox. Nothing matching is fine. */
export async function removeDevice(userId: string, deviceId: string, token?: string): Promise<void> {
  await ensurePushTables();
  const where = token === undefined ? "user_id = ? AND device_id = ?" : "user_id = ? AND token = ?";
  const args = [userId, token ?? deviceId];
  await entitlementWriteBatch([
    { sql: `DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE ${where})`, args },
    { sql: `DELETE FROM push_devices WHERE ${where}`, args },
  ]);
}

/** What a signed-out session leaves behind: its devices and their outbox. */
export function deleteBySessionStatements(sessionId: string): InStatement[] {
  return [
    { sql: "DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE session_id = ?)", args: [sessionId] },
    { sql: "DELETE FROM push_devices WHERE session_id = ?", args: [sessionId] },
  ];
}

/** Backstop for sign-out: the app calls DELETE first, this catches the rest. Never throws. */
export async function dropSessionDevices(sessionId: string): Promise<void> {
  try {
    await ensurePushTables();
    await entitlementWriteBatch(deleteBySessionStatements(sessionId));
  } catch (e) {
    console.error("[push] dropping a signed-out session's devices failed:", e instanceof Error ? e.message : String(e));
  }
}

/** Everything account removal takes. */
export function deletePushStatements(userId: string): InStatement[] {
  return [
    { sql: "DELETE FROM push_outbox WHERE user_id = ? OR device_id IN (SELECT id FROM push_devices WHERE user_id = ?)", args: [userId, userId] },
    { sql: "DELETE FROM push_devices WHERE user_id = ?", args: [userId] },
    { sql: "DELETE FROM push_settings WHERE user_id = ?", args: [userId] },
  ];
}

export async function deviceCount(userId: string): Promise<number> {
  await ensurePushTables();
  const rs = await (await getDb()).execute({ sql: "SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?", args: [userId] });
  return Number(rs.rows[0].n);
}

export async function getSwitches(userId: string): Promise<Switches> {
  await ensurePushTables();
  const rs = await (await getDb()).execute({ sql: "SELECT answered, verdict, friend_request, friend_case FROM push_settings WHERE user_id = ?", args: [userId] });
  const row = rs.rows[0];
  return Object.fromEntries(SWITCHES.map((s) => [s, row ? Number(row[s]) === 1 : true])) as Switches;
}

/** Changes only the switches given; a first write fills the rest with their default (on). */
export async function setSwitches(userId: string, patch: Partial<Switches>, now: Date = new Date()): Promise<Switches> {
  await ensurePushTables();
  const given = SWITCHES.filter((s) => patch[s] !== undefined);
  if (given.length > 0) {
    const nowIso = now.toISOString();
    await entitlementWriteBatch([
      {
        sql: `INSERT INTO push_settings (user_id, ${SWITCHES.join(", ")}, updated_at) VALUES (?, ${SWITCHES.map(() => "?").join(", ")}, ?)
              ON CONFLICT (user_id) DO UPDATE SET ${[...given.map((s) => `${s} = excluded.${s}`), "updated_at = excluded.updated_at"].join(", ")}`,
        args: [userId, ...SWITCHES.map((s) => (patch[s] === false ? 0 : 1)), nowIso],
      },
    ]);
  }
  return getSwitches(userId);
}

/**
 * Daily cleanup: delivery records a week after they finished, devices idle
 * for 90 days, devices of blocked accounts, rows that expired unsent, and
 * any outbox row whose device is gone. Returns the rows dropped.
 */
export async function prunePush(now: Date): Promise<number> {
  await ensurePushTables();
  const db = await getDb();
  const idle = new Date(now.getTime() - IDLE_DEVICE_DAYS * DAY_MS).toISOString();
  const done = new Date(now.getTime() - OUTBOX_KEEP_DAYS * DAY_MS).toISOString();
  const blocked = `user_id IN (SELECT id FROM "user" WHERE age_blocked_at IS NOT NULL)`;
  let dropped = 0;
  try {
    const rs = await db.batch(
      [
        { sql: `DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE ${blocked})`, args: [] },
        { sql: `DELETE FROM push_devices WHERE ${blocked}`, args: [] },
      ],
      "write",
    );
    dropped += rs[0].rowsAffected + rs[1].rowsAffected;
  } catch (e) {
    // A database nobody has signed in to yet has no user table.
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  const rs = await db.batch(
    [
      { sql: "DELETE FROM push_outbox WHERE done_at IS NOT NULL AND done_at < ?", args: [done] },
      // Past its expiry nothing can send it, and a platform with no sender never closes its rows.
      { sql: "DELETE FROM push_outbox WHERE done_at IS NULL AND expires_at < ?", args: [now.toISOString()] },
      { sql: "DELETE FROM push_outbox WHERE device_id IN (SELECT id FROM push_devices WHERE updated_at < ?)", args: [idle] },
      { sql: "DELETE FROM push_devices WHERE updated_at < ?", args: [idle] },
      { sql: "DELETE FROM push_outbox WHERE device_id NOT IN (SELECT id FROM push_devices)", args: [] },
    ],
    "write",
  );
  return dropped + rs.reduce((n, r) => n + r.rowsAffected, 0);
}
