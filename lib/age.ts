/**
 * The age check. Judge is for 13 and up. An account is confirmed once it has
 * a date of birth of 13 or more, an app-store age signal that allows it, or
 * (old app builds only) the "I'm 18 or older" tick. It is blocked when the
 * date says under 13, or the store says so outright (under13: true). Such a
 * block is final: only the owner can clear it, by hand. Its share pages
 * close at once and the account's data is deleted 7 days later
 * (lib/minor-deletion.ts).
 *
 * Blocks made before the 13+ rule (age_blocked_at without age_block_final)
 * were made by the old under-18 rule, so the person may give a date once:
 * 13 and over lifts the block, under 13 makes it final.
 *
 * The date of birth is kept (age_dob) only while the person is under 18,
 * since it is what tells us the day they turn 18; the daily cleanup clears
 * it after that. Whoever gave a date keeps only age_dob_at, and the younger
 * answer wins between the date and the store's signal (age_signal): teen
 * means under 18 by the date, or a store signal of "minor" whatever the date
 * says, until the store says adult. A store signal of under 13 blocks even
 * with a date of 13 or more on file. An under-13 date is not kept at all,
 * just the block.
 *
 * resolveViewer (lib/auth.ts) applies the rules below to every request it
 * looks up; routes answer with ageGateResponse before doing anything else.
 */

import { IN_LIST, jsonList } from "@/lib/d1";
import type { InStatement, InValue } from "@libsql/client";
import { NextResponse } from "next/server";
import type { AgeState } from "./account-types";
import { apiErrorBody } from "./api-errors";
import { underEighteen, underThirteen } from "./age-date";
import { brazilRefusal, geoToStored, needsParent, parseCountries, tightens, type Geo } from "./age-region";
import { getDb } from "./db";
import { ensureEntitlementTables, entitlementWriteBatch } from "./entitlements";
import { POLICY_VERSION } from "./policy";
import { signal } from "./signals";

export type AgeSource = "checkbox" | "platform" | "dob";

export type AgeRefusal = "age_blocked" | "age_unconfirmed" | "age_region" | "age_parent_pending";

/** Starting AI work or spending a credit: POST only. */
const NEEDS_CONFIRMED = [
  /^\/api\/(v1\/)?verdict$/,
  /^\/api\/v1\/clarify$/,
  /^\/api\/v1\/evidence$/,
  /^\/api\/v1\/cases$/,
  /^\/api\/v1\/cases\/[^/]+\/(judge|appeals)$/,
  /^\/api\/v1\/verdicts\/[^/]+\/appeals$/,
  /^\/api\/v1\/respond\/[^/]+(\/(appeals|evidence))?$/,
];

/** The path as the router matched it: /api/v1/%76erdict is /api/v1/verdict. */
export function requestPath(req: Request): string {
  const path = new URL(req.url).pathname;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function needsConfirmed(method: string, path: string): boolean {
  return method === "POST" && NEEDS_CONFIRMED.some((re) => re.test(path));
}

/** What a blocked account may still do: see its state, download its data, delete itself, and
 * finish a sign-in (the Apple code is kept so deletion can revoke it).
 * One blocked under the old rule (needsDob) may also give its date of birth and read the country hint for it.
 * Sign-out is under /api/auth, which never asks for this. */
function openWhenBlocked(method: string, path: string, age: AgeState): boolean {
  return (
    (path === "/api/v1/me" && (method === "GET" || method === "DELETE")) ||
    (path === "/api/v1/me/export" && method === "GET") ||
    (path === "/api/v1/me/push/device" && method === "DELETE") ||
    (path === "/api/v1/me/age" && (method === "POST" || method === "GET") && age.needsDob) ||
    path.startsWith("/api/v1/auth/")
  );
}

/** What an account refused for its region, or waiting for a parent, may still
 * do: the same as a blocked one, plus the parent request routes for the
 * latter. The age route stays open so the store country the apps send on
 * every launch can still tighten the rules. */
function openWhenHeld(method: string, path: string, age: AgeState): boolean {
  return (
    openWhenBlocked(method, path, age) ||
    (path === "/api/v1/me/age" && method === "POST") ||
    (age.parent !== undefined && (path === "/api/v1/me/parent" || path === "/api/v1/me/parent/resend"))
  );
}

/** Why a signed-in request must be refused, or null. */
export function ageRefusal(method: string, path: string, age: AgeState): AgeRefusal | null {
  if (age.blocked) return openWhenBlocked(method, path, age) ? null : "age_blocked";
  if (age.restricted) return openWhenHeld(method, path, age) ? null : "age_region";
  if (age.parent) return openWhenHeld(method, path, age) ? null : "age_parent_pending";
  if (!age.confirmed && needsConfirmed(method, path)) return "age_unconfirmed";
  return null;
}

/** The answer for a request the age check stops, else null. "unavailable":
 * the session lookup failed on a route that needs a confirmed age. */
export function ageGateResponse(lookup: { gate?: AgeRefusal | "unavailable" }): NextResponse | null {
  const headers = { "Cache-Control": "no-store" };
  if (!lookup.gate) return null;
  if (lookup.gate === "unavailable") {
    return NextResponse.json(apiErrorBody("unavailable", "Your account is unavailable right now."), {
      status: 503,
      headers,
    });
  }
  // `error` carries the code too: the apps match on it.
  return NextResponse.json({ error: lookup.gate, code: lookup.gate }, { status: 403, headers });
}


export type AgeFields = {
  confirmedAt?: unknown;
  blockedAt?: unknown;
  blockFinal?: unknown;
  dob?: unknown;
  dobAt?: unknown;
  signal?: unknown;
  signalAt?: unknown;
  /** The countries the date step stored, comma separated. */
  country?: unknown;
  quebec?: unknown;
  /** Support lifted the Brazil refusal for this account. */
  regionLiftedAt?: unknown;
  /** The parent_consent status mirrored on the account. */
  parent?: unknown;
};

/** The 18th-birthday cut-off in SQL: dates after it are under 18. On 29
 * February it is the 28th, as in yearsBefore (lib/age-date.ts). */
const adultCutoff = (at: string) => `CASE WHEN strftime('%m-%d', ${at}) = '02-29'
  THEN date(${at}, '-18 years', '-1 day') ELSE date(${at}, '-18 years') END`;
export const ADULT_CUTOFF_SQL = adultCutoff("'now'");

/** SQL: the store's "minor" signal still counts. It does not once the date
 * of birth (kept only until the cleanup after the 18th birthday) says 18 and
 * the signal was reported before that birthday; a signal reported after it
 * counts, as the store still says under 18. */
const minorSignalSql = (alias: string) => `(${alias}.age_signal = 'minor' AND NOT (${alias}.age_dob IS NOT NULL
    AND ${alias}.age_dob <= (${ADULT_CUTOFF_SQL})
    AND (${alias}.age_signal_at IS NULL OR ${alias}.age_dob > (${adultCutoff(`${alias}.age_signal_at`)}))))`;

/** SQL for "this user row is a teen", for an alias of the user table. Same
 * rule as ageStateOf, in UTC, except that a blocked row is not excluded: for
 * names and the child-safety prompt a blocked account stays on the careful
 * side, and its own state never reaches those paths as a teen anyway. */
export function teenSql(alias: string): string {
  return `((${alias}.age_dob IS NOT NULL AND ${alias}.age_dob > (${ADULT_CUTOFF_SQL}))
    OR ${minorSignalSql(alias)})`;
}

/** SQL: some account on the case (owner, respondent, a seat or an invite)
 * is under 18, or blocked by the age check (a blocked account stores no date). `id` is the SQL for the case id and appears four times. */
export const caseTeenExists = (id: string) => `EXISTS (SELECT 1 FROM "user" tu WHERE (${teenSql("tu")} OR tu.age_blocked_at IS NOT NULL) AND tu.id IN (
    SELECT owner_id FROM cases WHERE id = ${id} UNION SELECT respondent_user_id FROM cases WHERE id = ${id}
    UNION SELECT user_id FROM case_seats WHERE case_id = ${id} UNION SELECT user_id FROM case_invites WHERE case_id = ${id}))`;

export async function caseHasTeen(caseId: string): Promise<boolean> {
  const db = await getDb();
  const rs = await db.execute({ sql: `SELECT ${caseTeenExists("?")} AS teen`, args: [caseId, caseId, caseId, caseId] });
  return Number(rs.rows[0]?.teen) === 1;
}

/** SQL: the verdict's writer, or someone on its case, is a teen. `id` is the
 * SQL for the verdict id and appears twice. */
export const verdictTeenExists = (id: string) => `(EXISTS (SELECT 1 FROM verdict_meta m JOIN "user" u ON u.id = m.owner_user_id
                         WHERE m.verdict_id = ${id} AND (${teenSql("u")} OR u.age_blocked_at IS NOT NULL))
               OR EXISTS (SELECT 1 FROM verdict_meta m WHERE m.verdict_id = ${id} AND m.case_id IS NOT NULL
                          AND ${caseTeenExists("m.case_id")}))`;

/** A verdict its writer, or someone on its case, is a teen for. */
export async function verdictHasTeen(verdictId: string): Promise<boolean> {
  const { ensureOriginalsTables } = await import("./originals/db");
  await ensureOriginalsTables();
  const db = await getDb();
  const rs = await db.execute({ sql: `SELECT ${verdictTeenExists("?")} AS teen`, args: [verdictId, verdictId] });
  return Number(rs.rows[0]?.teen) === 1;
}

function minorSignalCounts(f: AgeFields, dob: string | null, now: Date): boolean {
  if (f.signal !== "minor") return false;
  if (dob === null || underEighteen(dob, now)) return true;
  // Adult by the date: only a signal reported after the 18th birthday counts.
  const raw = f.signalAt;
  const at = raw instanceof Date ? raw : typeof raw === "string" ? new Date(raw) : null;
  return at !== null && !Number.isNaN(at.getTime()) && !underEighteen(dob, at);
}

/** The account's state from its stored fields, as of `now`. */
export function ageStateOf(f: AgeFields, now = new Date()): AgeState {
  const blocked = f.blockedAt != null;
  const dob = typeof f.dob === "string" ? f.dob : null;
  const dated = f.dobAt != null || dob !== null;
  const teen = !blocked && ((dob !== null && underEighteen(dob, now)) || minorSignalCounts(f, dob, now));
  const countries = parseCountries(f.country);
  const restricted = !blocked && f.regionLiftedAt == null && brazilRefusal(teen, countries);
  const held = !blocked && !restricted && f.parent !== "approved" && needsParent(dob, countries, f.quebec != null, now);
  const parent = held ? (f.parent === "declined" || f.parent === "revoked" ? f.parent : "pending") : null;
  return {
    confirmed: f.confirmedAt != null,
    blocked,
    teen,
    needsDob: !dated && (!blocked || f.blockFinal == null),
    ...(restricted && { restricted: true }),
    ...(parent && { parent }),
  };
}

export async function readAge(userId: string, now = new Date()): Promise<AgeState> {
  const db = await getDb();
  const rs = await db.execute({
    sql: `SELECT age_confirmed_at, age_blocked_at, age_block_final, age_dob, age_dob_at, age_signal, age_signal_at,
            age_country, age_quebec, age_region_lifted_at, age_parent
          FROM "user" WHERE id = ?`,
    args: [userId],
  });
  const row = rs.rows[0];
  return ageStateOf(
    {
      confirmedAt: row?.age_confirmed_at,
      blockedAt: row?.age_blocked_at,
      blockFinal: row?.age_block_final,
      dob: row?.age_dob,
      dobAt: row?.age_dob_at,
      signal: row?.age_signal,
      signalAt: row?.age_signal_at,
      country: row?.age_country,
      quebec: row?.age_quebec,
      regionLiftedAt: row?.age_region_lifted_at,
      parent: row?.age_parent,
    },
    now,
  );
}

/** True when the account is a teen right now (false for an unknown id). */
export async function isTeen(userId: string, now = new Date()): Promise<boolean> {
  return (await readAge(userId, now)).teen;
}

/**
 * An adult confirmation: the old builds' tick, or a store signal saying 18+.
 * Keeps the first confirmation time; the source is the latest one. A tick
 * never changes a teen, and a store signal of adult never overrides a teen date.
 */
export async function confirmAdult(userId: string, source: "checkbox" | "platform", now = new Date()): Promise<AgeState> {
  const before = await readAge(userId, now);
  if (before.blocked || (source === "checkbox" && before.teen)) return before;
  const db = await getDb();
  await db.execute({
    sql: `UPDATE "user" SET age_confirmed_at = COALESCE(age_confirmed_at, ?), age_source = ?,
            age_signal = CASE WHEN ? = 'platform' THEN 'adult' ELSE age_signal END WHERE id = ?`,
    args: [now.toISOString(), source, source, userId],
  });
  return readAge(userId, now);
}

/** Blocks the account for good, which also makes an old block final; the 7
 * days before the account's data goes (lib/minor-deletion.ts) count from
 * age_block_final_at, the moment it became final.
 * Signals only the first time. Null when a date landed first and nothing
 * changed, unless `overDate`: the store's under-13 signal blocks whatever
 * date is on file. */
export async function blockMinor(userId: string, now = new Date(), overDate = false): Promise<AgeState | null> {
  const before = await readAge(userId, now);
  const { ensureAnalyticsTables } = await import("./analytics/db");
  await ensureAnalyticsTables();
  // A date that landed after the caller read the state wins, unless overDate.
  const [done] = await entitlementWriteBatch([
    {
      sql: `UPDATE "user" SET age_blocked_at = COALESCE(age_blocked_at, ?),
              age_block_final_at = CASE WHEN age_block_final IS NULL THEN ? ELSE age_block_final_at END, age_block_final = '1'
            WHERE id = ?${overDate ? "" : " AND age_dob_at IS NULL"}`,
      args: [now.toISOString(), now.toISOString(), userId],
    },
    ...withGuard(eventDeletes(userId), { sql: `EXISTS (SELECT 1 FROM "user" WHERE id = ? AND age_block_final = '1')`, args: [userId] }),
  ]);
  if (done.rowsAffected === 0) return null;
  if (!before.blocked) signal("age_blocked");
  return readAge(userId, now);
}

/** Each statement ANDed with a condition, so it only runs when it holds. */
function withGuard(statements: InStatement[], guard: { sql: string; args: InValue[] }): InStatement[] {
  return statements.map((st) => {
    const { sql, args = [] } = typeof st === "string" ? { sql: st } : st;
    return { sql: `${sql} AND ${guard.sql}`, args: [...(args as InValue[]), ...guard.args] };
  });
}

/** Their stored usage events, and the signed-out ones from devices linked to them. */
function eventDeletes(userId: string): InStatement[] {
  return [
    { sql: "DELETE FROM events WHERE user_id = ?", args: [userId] },
    {
      sql: "DELETE FROM events WHERE user_id IS NULL AND device_id IN (SELECT device_id FROM account_devices WHERE user_id = ?)",
      args: [userId],
    },
  ];
}

/** True when usage events must not be kept for the account: a teen, or blocked. */
export async function eventsOff(userId: string): Promise<boolean> {
  const age = await readAge(userId);
  return age.teen || age.blocked;
}

/** The teen flag as of now, for work that started when it may have been false. */
export async function teenNow(userId: string, wasTeen: boolean): Promise<boolean> {
  return wasTeen || (await isTeen(userId).catch(() => false));
}

/**
 * What recording a teen changes besides the account row, so that it commits
 * in the same batch: a training consent that is on is turned off (with a
 * ledger row saying it was automatic), their earlier verdicts and cases stop
 * showing names, and the usage events already stored for them go.
 */
async function teenStatements(userId: string, nowIso: string, guard: { sql: string; args: InValue[] }): Promise<InStatement[]> {
  const [{ ensureOriginalsTables }, { ensureFeedbackTables, withdrawStatements }, { ensureAnalyticsTables }] = await Promise.all([
    import("./originals/db"),
    import("./feedback/db"),
    import("./analytics/db"),
  ]);
  await ensureOriginalsTables();
  await ensureFeedbackTables();
  await ensureAnalyticsTables();
  const onCase = `SELECT id FROM cases WHERE owner_id = ? OR respondent_user_id = ?
    UNION SELECT case_id FROM case_invites WHERE user_id = ? UNION SELECT case_id FROM case_seats WHERE user_id = ?`;
  const statements: InStatement[] = [
    {
      sql: `INSERT INTO consent_ledger (user_id, choice, source, at, policy_version, wording_key, wording_text, lang, platform)
            SELECT ?, 'off', 'switch', ?, ?, 'age.teenWithdrawn', ?, 'en', 'web'
            WHERE EXISTS (SELECT 1 FROM consent_state WHERE user_id = ? AND choice = 'on')`,
      args: [userId, nowIso, POLICY_VERSION, "Turned off automatically because the account is under 18.", userId],
    },
    {
      sql: "UPDATE consent_state SET choice = 'off', updated_at = ?, policy_version = ? WHERE user_id = ? AND choice = 'on'",
      args: [nowIso, POLICY_VERSION, userId],
    },
    ...withdrawStatements(userId, nowIso),
    {
      sql: "UPDATE verdict_meta SET names_visible = 0, updated_at = ? WHERE owner_user_id = ? AND names_visible = 1",
      args: [nowIso, userId],
    },
    {
      sql: `UPDATE verdict_meta SET names_visible = 0, updated_at = ?
            WHERE kind = 'case' AND names_visible = 1 AND case_id IN (${onCase})`,
      args: [nowIso, userId, userId, userId, userId],
    },
    {
      sql: `UPDATE cases SET names_visible = 0 WHERE names_visible = 1 AND id IN (${onCase})`,
      args: [userId, userId, userId, userId],
    },
    ...eventDeletes(userId),
  ];
  // Only when this request's own write to the account row took effect.
  return withGuard(statements, guard);
}

/**
 * A store signal that says under 18. It makes the account a teen at once,
 * whatever date is on file, and leaves needsDob as it was, so the date still
 * decides for an account without one. Only an explicit `under13: true`
 * blocks, and it does so even over a date of 13 or more. The apps send it on
 * every launch, so for an account that is already a teen it only refreshes
 * the signal and its time (the time is what lets it expire on the 18th
 * birthday) and runs none of the teen changes again.
 */
export async function recordMinorSignal(userId: string, under13: boolean | undefined, now = new Date()): Promise<AgeState> {
  const before = await readAge(userId, now);
  // Explicit, so it also makes an old block final.
  if (under13 === true) return (await blockMinor(userId, now, true)) ?? readAge(userId, now);
  if (before.blocked) return before;
  const nowIso = now.toISOString();
  if (before.teen) {
    // An adult signal that landed after the read is not overwritten here; the full write below takes over.
    const [done] = await entitlementWriteBatch([
      {
        sql: `UPDATE "user" SET age_signal = 'minor', age_signal_at = ?
              WHERE id = ? AND age_blocked_at IS NULL AND (age_signal IS NULL OR age_signal = 'minor')`,
        args: [nowIso, userId],
      },
    ]);
    if (done.rowsAffected > 0) return readAge(userId, now);
  }
  await entitlementWriteBatch([
    {
      sql: `UPDATE "user" SET age_confirmed_at = COALESCE(age_confirmed_at, ?), age_source = COALESCE(age_source, 'platform'),
              age_signal = 'minor', age_signal_at = ?
            WHERE id = ? AND age_blocked_at IS NULL`,
      args: [nowIso, nowIso, userId],
    },
    ...(await teenStatements(userId, nowIso, {
      sql: `EXISTS (SELECT 1 FROM "user" WHERE id = ? AND age_blocked_at IS NULL)`,
      args: [userId],
    })),
  ]);
  return readAge(userId, now);
}

/**
 * The date of birth, once. Null when one was already given: only the owner
 * changes it, by clearing age_dob and age_dob_at by hand. Under 13 blocks the
 * account for good and keeps no date; 13 to 17 keeps it and writes the teen
 * changes in the same batch; 18 and over keeps only that a date was given. An
 * account blocked under the old rule gets its one date here too: 13 or more
 * lifts the block. A teen's places (lib/age-region.ts) are stored with the
 * date, once; the parent step and the Brazil refusal follow from them.
 */
export async function submitDob(
  userId: string,
  dob: string,
  now = new Date(),
  claims: string[] = [],
  geo: Geo = {},
): Promise<AgeState | null> {
  const before = await readAge(userId, now);
  if (before.blocked && !before.needsDob) return before;
  if (!before.needsDob) return null;
  if (underThirteen(dob, now)) return blockMinor(userId, now);
  const nowIso = now.toISOString();
  const teen = underEighteen(dob, now);
  // The places are kept for a teen by any signal: a store minor signal makes a
  // teen of someone who typed an adult date, and Brazil still applies to them.
  const keepPlaces = teen || before.teen;
  const places = geoToStored(geo);
  const [done] = await entitlementWriteBatch([
    {
      sql: `UPDATE "user" SET age_dob = ?, age_dob_at = ?, age_confirmed_at = COALESCE(age_confirmed_at, ?), age_source = 'dob',
              age_blocked_at = NULL, age_block_final = NULL, age_country = ?, age_quebec = ?
            WHERE id = ? AND age_dob_at IS NULL AND age_block_final IS NULL`,
      args: [teen ? dob : null, nowIso, nowIso, keepPlaces && places.countries.length ? places.countries.join(",") : null, keepPlaces && places.quebec ? "1" : null, userId],
    },
    // Only after this request's own write took effect.
    ...(await sameWrite(userId, nowIso, dob, teen, claims)),
  ]);
  if (done.rowsAffected === 0) return null;
  const age = await readAge(userId, now);
  if (age.parent) await (await import("./parent-consent")).ensureParentRow(userId, now, true);
  return age;
}

/**
 * The store's country, which the apps send on every launch. It can only
 * tighten what the date step stored: it is added when it brings Brazil's
 * rule or a higher parent age, and ignored otherwise (moving to a looser
 * country is a request to support, which clears the stored places).
 */
export async function recordStoreCountry(userId: string, country: string, now = new Date()): Promise<AgeState> {
  const held = (await readAge(userId, now)).parent !== undefined;
  const db = await getDb();
  for (let tries = 0; tries < 3; tries++) {
    const rs = await db.execute({ sql: `SELECT age_country, age_quebec FROM "user" WHERE id = ?`, args: [userId] });
    const row = rs.rows[0];
    const stored = typeof row?.age_country === "string" ? row.age_country : null;
    const countries = parseCountries(stored);
    // A teen by any signal, the store's minor signal included.
    if (!row || !(await readAge(userId, now)).teen || !tightens(country, countries, row.age_quebec != null)) break;
    const next = [...countries, country].sort().join(",");
    const done = await db.execute({
      sql: `UPDATE "user" SET age_country = ? WHERE id = ? AND age_country IS ?`,
      args: [next, userId, stored],
    });
    if (done.rowsAffected > 0) break;
  }
  const age = await readAge(userId, now);
  // A hold that begins now starts its 30 days now.
  if (age.parent) await (await import("./parent-consent")).ensureParentRow(userId, now, !held);
  return age;
}

async function sameWrite(userId: string, nowIso: string, dob: string, teen: boolean, claims: string[]): Promise<InStatement[]> {
  const guard = {
    sql: `EXISTS (SELECT 1 FROM "user" WHERE id = ? AND age_dob_at = ? AND age_dob IS ?)`,
    args: [userId, nowIso, teen ? dob : null] as InValue[],
  };
  const lift: InStatement[] = claims.length
    ? [
        {
          sql: `UPDATE welcome_claims SET age_blocked_at = NULL WHERE claim IN ${IN_LIST}
                AND age_block_final IS NULL AND ${guard.sql}`,
          args: [jsonList(claims), ...guard.args],
        },
      ]
    : [];
  return [...lift, ...(teen ? await teenStatements(userId, nowIso, guard) : [])];
}

/** Clears the date of birth of everyone who has turned 18, and with it a
 * minor signal reported before that birthday. age_dob_at stays and says a
 * date was given. */
export async function clearAdultDobs(): Promise<number> {
  const db = await getDb();
  try {
    // A minor signal reported before the 18th birthday ends with the date.
    await db.execute(`UPDATE "user" SET age_signal = NULL, age_signal_at = NULL
      WHERE age_signal = 'minor' AND age_dob IS NOT NULL AND age_dob <= (${ADULT_CUTOFF_SQL})
        AND (age_signal_at IS NULL OR age_dob > (${adultCutoff("age_signal_at")}))`);
    const rs = await db.execute(`UPDATE "user" SET age_dob = NULL WHERE age_dob IS NOT NULL AND age_dob <= (${ADULT_CUTOFF_SQL})`);
    return rs.rowsAffected;
  } catch (e) {
    // Startup cleanup can run before the sign-in migration added the column.
    if (/no such (column|table)/i.test(e instanceof Error ? e.message : String(e))) return 0;
    throw e;
  }
}

/** A blocked account deleting itself: the block stays with the scrambled
 * email kept for the welcome credit (lib/auth.ts welcomeClaim), so a new
 * account with that email starts blocked. A block made under the old rule
 * (`final` false) stays one that a date of birth can lift. */
export async function keepBlock(claim: string, final: boolean, now = new Date()): Promise<void> {
  await ensureEntitlementTables();
  const db = await getDb();
  await db.execute({
    sql: `INSERT INTO welcome_claims (claim, created_at, age_blocked_at, age_block_final) VALUES (?, ?, ?, ?)
          ON CONFLICT (claim) DO UPDATE SET age_blocked_at = COALESCE(age_blocked_at, excluded.age_blocked_at),
            age_block_final = COALESCE(excluded.age_block_final, age_block_final)`,
    args: [claim, now.toISOString(), now.toISOString(), final ? "1" : null],
  });
}

/** When that email's earlier account was blocked, and whether the block is
 * final, else null. `legacy` is the claim stored before aliases were folded
 * together. */
export async function keptBlock(claim: string, legacy?: string | null): Promise<{ at: string; final: boolean } | null> {
  await ensureEntitlementTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: "SELECT min(age_blocked_at) AS at, max(age_block_final) AS final FROM welcome_claims WHERE claim IN (?, ?)",
    args: [claim, legacy ?? claim],
  });
  const at = rs.rows[0]?.at;
  return at == null ? null : { at: String(at), final: rs.rows[0].final != null };
}

/** The case row as its viewers may be told: names are off, whatever is stored,
 * while anyone on the case is under 18. */
export async function withEffectiveNames<T extends { id: string; namesVisible: boolean }>(row: T): Promise<T> {
  return row.namesVisible && (await caseHasTeen(row.id)) ? { ...row, namesVisible: false } : row;
}
