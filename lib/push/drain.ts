/**
 * The drain: claims due outbox rows, re-checks each, sends it and records the
 * result. It runs after the response (or after the email) and again on the
 * sweep, never inside a request that someone waits on. A row can go out
 * twice only if the process dies between the provider's answer and the write
 * of "sent"; the collapse id makes the phone show one. Server only.
 */

import { entitlementWriteBatch } from "@/lib/entitlements";
import { alertSentry } from "@/lib/alert";
import { signal } from "@/lib/signals";
import { pushEnabled } from "@/lib/features";
import { sendApns, apnsConfigured, SEND_TIMEOUT_MS } from "./apns";
import { sendFcm, fcmConfigured } from "./fcm";
import { badgeFor, countPushStatement, ensurePushTables } from "./db";
import { buildPush } from "./payload";
import { sendCheck, type SendableRow } from "./queue";
import type { PushDevice, SendResult } from "./result";
import type { PushTexts } from "./texts";

export const CLAIM_LIMIT = 20;
export const BUDGET_MS = 20_000;
export const IN_FLIGHT = 4;
const LOCK_MS = 60_000;
const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000];
const AUTH_BACKOFF_MS = 120_000;
const MAX_DEAD_FAILURES = 3;

type Platform = "ios" | "android";
/** The signal is aborted when the drain gives up on the call; a sender then makes no further request. */
export type Sender = (device: PushDevice, message: NonNullable<ReturnType<typeof buildPush>>, signal?: AbortSignal) => Promise<SendResult>;
export type Senders = Partial<Record<Platform, Sender>>;

export type DrainDeps = {
  senders?: Senders;
  texts?: PushTexts;
  /** Milliseconds, for the budget and for the times written. */
  clock?: () => number;
  budgetMs?: number;
  /** Cuts a sender that never answers; the transports have their own 5 s limit inside. */
  sendTimeoutMs?: number;
};

export type DrainStats = { claimed: number; sent: number; dropped: number; failed: number; retried: number; returned: number };

/** The senders whose keys are in the environment. */
export function configuredSenders(env: Record<string, string | undefined> = process.env): Senders {
  return {
    ...(apnsConfigured(env) ? { ios: (d, m, signal) => sendApns(d, m, { env, signal }) } : {}),
    ...(fcmConfigured(env) ? { android: (d, m, signal) => sendFcm(d, m, { env, signal }) } : {}),
  };
}

type Claimed = { id: string; userId: string; attempts: number; expiresAt: string };

const done = (id: string, status: "sent" | "dropped" | "failed", reason: string | null, nowIso: string) => ({
  sql: "UPDATE push_outbox SET status = ?, reason = ?, locked_until = NULL, done_at = ? WHERE id = ?",
  args: [status, reason, nowIso, id],
});

const giveBack = (id: string, nextIso: string | null, uncount: boolean) => ({
  sql: `UPDATE push_outbox SET status = 'pending', locked_until = NULL, attempts = attempts - ?, next_at = COALESCE(?, next_at) WHERE id = ?`,
  args: [uncount ? 1 : 0, nextIso, id],
});

const dropDevice = (deviceId: string) => [
  { sql: "DELETE FROM push_outbox WHERE device_id = ? AND status IN ('pending','sending')", args: [deviceId] },
  { sql: "DELETE FROM push_devices WHERE id = ?", args: [deviceId] },
];

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: T, cut: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<T>((r) =>
      (timer = setTimeout(() => {
        cut();
        r(onTimeout);
      }, ms)),
    ),
  ]).finally(() => clearTimeout(timer));
}

let tail: Promise<unknown> = Promise.resolve();

/**
 * Claims, sends and records one batch of due pushes. Never throws. Drains in
 * this process run one after the other, so the badge a push carries already
 * counts the pushes the drain before it sent.
 */
export function drainPush(deps: DrainDeps = {}): Promise<DrainStats> {
  const run = tail.then(() => drainOnce(deps));
  tail = run.catch(() => undefined);
  return run;
}

async function drainOnce(deps: DrainDeps): Promise<DrainStats> {
  const stats: DrainStats = { claimed: 0, sent: 0, dropped: 0, failed: 0, retried: 0, returned: 0 };
  try {
    if (!pushEnabled()) return stats;
    const senders = deps.senders ?? configuredSenders();
    const platforms = (["ios", "android"] as const).filter((p) => senders[p]);
    if (platforms.length === 0) return stats;
    const clock = deps.clock ?? Date.now;
    const started = clock();
    const budget = deps.budgetMs ?? BUDGET_MS;
    const iso = (ms = clock()) => new Date(ms).toISOString();
    await ensurePushTables();

    // Only what fits the time left: IN_FLIGHT sends at a time, SEND_TIMEOUT_MS each, at worst.
    const limit = Math.max(1, Math.min(CLAIM_LIMIT, IN_FLIGHT * Math.floor(budget / SEND_TIMEOUT_MS)));
    const nowIso = iso(started);
    const [claim] = await entitlementWriteBatch([
      {
        sql: `UPDATE push_outbox SET status = 'sending', locked_until = ?, attempts = attempts + 1
              WHERE id IN (
                SELECT o.id FROM push_outbox o LEFT JOIN push_devices d ON d.id = o.device_id
                WHERE ((o.status = 'pending' AND o.next_at <= ?) OR (o.status = 'sending' AND o.locked_until <= ?))
                  AND (d.id IS NULL OR d.platform IN (${platforms.map(() => "?").join(", ")}))
                ORDER BY o.next_at LIMIT ?)
              RETURNING id, user_id, attempts, expires_at`,
        args: [iso(started + LOCK_MS), nowIso, nowIso, ...platforms, limit],
      },
    ]);
    const rows: Claimed[] = claim.rows.map((r) => ({ id: String(r.id), userId: String(r.user_id), attempts: Number(r.attempts), expiresAt: String(r.expires_at) }));
    stats.claimed = rows.length;

    // One person's pushes go one after the other, so each carries the count the one before left.
    const lanes = new Map<string, Promise<void>>();
    const inLane = (userId: string, fn: () => Promise<void>): Promise<void> => {
      const run = (lanes.get(userId) ?? Promise.resolve()).then(fn);
      lanes.set(userId, run.catch(() => undefined));
      return run;
    };

    const paused = new Set<Platform>();
    const alerted = new Set<Platform>();
    const unsent: Claimed[] = [];
    let next = 0;

    const handle = async (c: Claimed): Promise<void> => {
      const at = iso();
      const check = await sendCheck(c.id, new Date(at));
      if (!check.ok) {
        stats.dropped += 1;
        console.info(`[push] dropped reason=${check.reason}`);
        await entitlementWriteBatch([done(c.id, "dropped", check.reason, at)]);
        return;
      }
      const row: SendableRow = check.row;
      const message = buildPush(row.kind, row.ref, row.device.locale, deps.texts);
      if (!message) {
        stats.dropped += 1;
        console.info(`[push] dropped kind=${row.kind} reason=no_text`);
        await entitlementWriteBatch([done(c.id, "dropped", "no_text", at)]);
        return;
      }
      const badge = await badgeFor(row.userId, row.kind, row.ref);
      if (badge !== undefined) message.badge = badge;
      const platform = row.device.platform;
      if (paused.has(platform)) {
        stats.returned += 1;
        await entitlementWriteBatch([giveBack(c.id, iso(clock() + AUTH_BACKOFF_MS), true)]);
        return;
      }
      const device: PushDevice = { platform, token: row.device.token, apnsHost: row.device.apnsHost };
      const abort = new AbortController();
      const result = await withTimeout<SendResult>(
        senders[platform]!(device, message, abort.signal).catch(() => ({ kind: "retry", reason: "error" }) as SendResult),
        deps.sendTimeoutMs ?? SEND_TIMEOUT_MS + 1000,
        { kind: "retry", reason: "timeout" },
        () => abort.abort(),
      );
      await record(c, row, platform, result);
    };

    const record = async (c: Claimed, row: SendableRow, platform: Platform, r: SendResult): Promise<void> => {
      const at = iso();
      const tag = `kind=${row.kind} platform=${platform}`;
      switch (r.kind) {
        case "ok": {
          stats.sent += 1;
          console.info(`[push] sent ${tag}`);
          await entitlementWriteBatch([
            done(c.id, "sent", null, at),
            countPushStatement(row.userId, row.kind, row.ref, c.id, at),
            {
              sql: "UPDATE push_devices SET last_ok_at = ?, failures = 0, apns_host = COALESCE(?, apns_host) WHERE id = ?",
              args: [at, r.apnsHost ?? null, row.device.id],
            },
          ]);
          return;
        }
        case "dead": {
          stats.dropped += 1;
          console.info(`[push] dropped ${tag} reason=dead_token`);
          await entitlementWriteBatch([done(c.id, "dropped", "dead_token", at), ...dropDevice(row.device.id)]);
          return;
        }
        case "token_fault": {
          stats.failed += 1;
          signal("push_failed", `${tag} reason=${r.reason}`);
          await entitlementWriteBatch([
            done(c.id, "failed", r.reason, at),
            { sql: "UPDATE push_devices SET failures = failures + 1 WHERE id = ?", args: [row.device.id] },
            { sql: "DELETE FROM push_outbox WHERE status IN ('pending','sending') AND device_id IN (SELECT id FROM push_devices WHERE id = ? AND failures >= ?)", args: [row.device.id, MAX_DEAD_FAILURES] },
            { sql: "DELETE FROM push_devices WHERE id = ? AND failures >= ?", args: [row.device.id, MAX_DEAD_FAILURES] },
          ]);
          return;
        }
        case "retry": {
          const wait = BACKOFF_MS[c.attempts - 1];
          const at2 = clock() + (wait ?? 0);
          if (wait === undefined || at2 >= Date.parse(c.expiresAt)) {
            stats.failed += 1;
            signal("push_failed", `${tag} reason=${wait === undefined ? "retries" : "expired"}`);
            await entitlementWriteBatch([done(c.id, "failed", wait === undefined ? "retries" : "expired", at)]);
          } else {
            stats.retried += 1;
            console.info(`[push] retry ${tag} reason=${r.reason}`);
            await entitlementWriteBatch([giveBack(c.id, iso(at2), false)]);
          }
          return;
        }
        case "auth": {
          paused.add(platform);
          stats.returned += 1;
          if (!alerted.has(platform)) {
            alerted.add(platform);
            const why = `${platform} provider refused the push credentials (${r.reason})`;
            console.error(`[alert:push] ${why}`);
            alertSentry("alert", "push", why);
          }
          await entitlementWriteBatch([giveBack(c.id, iso(clock() + AUTH_BACKOFF_MS), true)]);
          return;
        }
        case "fail": {
          stats.failed += 1;
          signal("push_failed", `${tag} reason=${r.reason}`);
          if (r.alert) {
            const why = `${platform} request refused (${r.reason})`;
            console.error(`[alert:push] ${why}`);
            alertSentry("alert", "push", why);
          }
          await entitlementWriteBatch([done(c.id, "failed", r.reason.slice(0, 40), at)]);
          return;
        }
      }
    };

    const worker = async () => {
      for (;;) {
        const c = rows[next++];
        if (!c) return;
        if (clock() - started >= budget) {
          unsent.push(c);
          continue;
        }
        try {
          await inLane(c.userId, () => handle(c));
        } catch (e) {
          // The row stays 'sending' and is claimed again when its lock runs out.
          console.error("[push] drain row failed:", e instanceof Error ? e.message : String(e));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, rows.length) }, worker));

    if (unsent.length > 0) {
      stats.returned += unsent.length;
      await entitlementWriteBatch(unsent.map((c) => giveBack(c.id, null, true)));
    }
  } catch (e) {
    console.error("[push] drain failed:", e instanceof Error ? e.message : String(e));
  }
  return stats;
}

/** Fire and forget: drains once, and never throws or holds the caller. */
export function kickPush(deps: DrainDeps = {}): Promise<void> {
  return drainPush(deps).then(
    () => undefined,
    () => undefined,
  );
}
