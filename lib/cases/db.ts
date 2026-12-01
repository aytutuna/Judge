/**
 * Two-sided cases: tables and reads. Writes live in service.ts, judging.ts
 * and sweep.ts and always go through the entitlements module's serialized,
 * busy-retried batch writer (entitlementWriteBatch), so case writes and
 * credit writes never race each other. No interactive transactions.
 *
 * The tables here hold anonymized text only. Each party's original (text as
 * written, raw transcripts, name map) and display name are kept encrypted:
 * originals in the `originals` table (lib/originals), display names in the
 * sealed `display_*` columns. case_people keeps keyed, case-salted
 * fingerprints of names (lib/evidence caseNameKeys), never names.
 * Rows are never deleted: removal blanks personal data and closes the links.
 *
 * Timestamps are ISO-8601 UTC strings, so string order is time order.
 */

import type { Row } from "@libsql/client";
import { IN_LIST, jsonList, type Db } from "@/lib/d1";
import type { CaseMode, CaseStatus, PartyLetter, AppealStatus } from "@/lib/case-types";
import { getDb, schemaManaged } from "@/lib/db";
import { PARTY_CHECK, PARTY_CHECK_WIDE, rebuildTable } from "@/lib/db-rebuild";
import { ensureEntitlementTables } from "@/lib/entitlements";
import type { KnownPerson } from "@/lib/evidence";
import type { Lang } from "@/lib/i18n";
import { isLang } from "@/lib/langs";
import { parseVenue, type Venue } from "@/lib/venues";
import { VerdictResult, type AppealOutcome, type EvidenceKind, type Tier } from "@/lib/types";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS cases (
    id                  TEXT PRIMARY KEY,
    owner_id            TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN
                          ('awaiting_respondent','judging','judged','failed','expired')),
    mode                TEXT CHECK (mode IN ('two_sided','one_sided')),
    framework           TEXT NOT NULL,
    lang                TEXT NOT NULL,
    invite_nonce        TEXT NOT NULL,
    invite_hash         TEXT NOT NULL UNIQUE,
    idempotency_key     TEXT,
    reservation_id      TEXT,
    judging_token       TEXT,
    judging_started_at  TEXT,
    respondent_idem     TEXT,
    respondent_user_id  TEXT,
    respondent_claim_nonce TEXT,
    attempts            INTEGER NOT NULL DEFAULT 0,
    last_error          TEXT CHECK (last_error IN ('quota','unavailable')),
    owner_notified      INTEGER NOT NULL DEFAULT 0,
    expires_at          TEXT NOT NULL,
    judged_at           TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cases_owner_idem ON cases (owner_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL`,
  "CREATE INDEX IF NOT EXISTS cases_owner ON cases (owner_id, created_at)",
  "CREATE INDEX IF NOT EXISTS cases_status_expires ON cases (status, expires_at)",
  "CREATE INDEX IF NOT EXISTS cases_status_started ON cases (status, judging_started_at)",
  `CREATE INDEX IF NOT EXISTS cases_respondent ON cases (respondent_user_id)
    WHERE respondent_user_id IS NOT NULL`,
  // Side B keeps its link and respondent in the cases columns; sides C and D
  // (cases.sides > 2) each have a row here.
  `CREATE TABLE IF NOT EXISTS case_invites (
    case_id         TEXT NOT NULL,
    party           TEXT NOT NULL CHECK (party IN ('c','d')),
    invite_nonce    TEXT NOT NULL,
    invite_hash     TEXT NOT NULL UNIQUE,
    respondent_idem TEXT,
    user_id         TEXT,
    claim_nonce     TEXT,
    answered_at     TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (case_id, party)
  )`,
  "CREATE INDEX IF NOT EXISTS case_invites_user ON case_invites (user_id) WHERE user_id IS NOT NULL",
  // Who opened the one shared link and took a side before answering. The
  // nonce is the claim secret's, kept when the answer lands; typing_at is the
  // last heartbeat and only ever says "typing", never what.
  `CREATE TABLE IF NOT EXISTS case_seats (
    case_id    TEXT NOT NULL,
    party      TEXT NOT NULL CHECK (party IN ('b','c','d')),
    nonce      TEXT NOT NULL,
    user_id    TEXT,
    opened_at  TEXT NOT NULL,
    typing_at  TEXT,
    seen_at    TEXT,
    PRIMARY KEY (case_id, party)
  )`,
  // Shared-link tokens that were rotated away. They keep working for a request
  // that proves a seat or an answer, and can no longer take a new seat.
  `CREATE TABLE IF NOT EXISTS case_retired_links (
    invite_hash TEXT PRIMARY KEY,
    case_id     TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS case_seats_user ON case_seats (user_id) WHERE user_id IS NOT NULL",
  `CREATE TABLE IF NOT EXISTS case_sides (
    case_id       TEXT NOT NULL,
    party         TEXT NOT NULL CHECK (party IN ('a','b','c','d')),
    text          TEXT NOT NULL,
    submitted_at  TEXT NOT NULL,
    PRIMARY KEY (case_id, party)
  )`,
  // A side written by someone who was signed out: when they ticked "I am 18
  // or older" and the private-details agreement with their answer.
  `CREATE TABLE IF NOT EXISTS case_side_attest (
    case_id              TEXT NOT NULL,
    party                TEXT NOT NULL CHECK (party IN ('a','b','c','d')),
    adult_confirmed_at   TEXT NOT NULL,
    sensitive_agreed_at  TEXT NOT NULL,
    PRIMARY KEY (case_id, party)
  )`,
  `CREATE TABLE IF NOT EXISTS case_appeals (
    id              TEXT PRIMARY KEY,
    case_id         TEXT NOT NULL,
    party           TEXT NOT NULL CHECK (party IN ('a','b','c','d')),
    user_id         TEXT,
    text            TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('judging','judged','failed')),
    error           TEXT CHECK (error IN ('quota','unavailable','refused')),
    error_reason    TEXT CHECK (error_reason IN ('support')),
    reservation_id  TEXT NOT NULL,
    attempt_token   TEXT NOT NULL,
    base_seq        INTEGER NOT NULL,
    result_seq      INTEGER,
    outcome         TEXT CHECK (outcome IN ('upheld','overturned','changed')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    UNIQUE (case_id, party)
  )`,
  "CREATE INDEX IF NOT EXISTS case_appeals_status ON case_appeals (status, updated_at)",
  `CREATE TABLE IF NOT EXISTS case_evidence (
    id          TEXT PRIMARY KEY,
    case_id     TEXT NOT NULL,
    party       TEXT NOT NULL CHECK (party IN ('a','b','c','d')),
    appeal_id   TEXT,
    seq         INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('chat','document','photo','other')),
    transcript  TEXT NOT NULL,
    created_at  TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS case_evidence_case ON case_evidence (case_id, party, appeal_id, seq)",
  `CREATE TABLE IF NOT EXISTS case_people (
    case_id   TEXT NOT NULL,
    name_key  TEXT NOT NULL,
    label     TEXT NOT NULL,
    PRIMARY KEY (case_id, name_key)
  )`,
  `CREATE TABLE IF NOT EXISTS case_verdicts (
    case_id     TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    verdict_id  TEXT NOT NULL UNIQUE,
    appeal_id   TEXT,
    mode        TEXT NOT NULL CHECK (mode IN ('two_sided','one_sided')),
    created_at  TEXT NOT NULL,
    PRIMARY KEY (case_id, seq)
  )`,
];

const globalForCases = globalThis as unknown as {
  __verdictCasesReady?: { client: Db; ready: Promise<void> };
};

/** Creates the case tables once per process (per database client). The
 * entitlement tables come first: case writes use premium_usage.hold_until. */
export async function ensureCaseTables(): Promise<void> {
  if (schemaManaged()) return;
  await ensureEntitlementTables();
  const client = await getDb();
  const cached = globalForCases.__verdictCasesReady;
  if (cached?.client === client) return cached.ready;
  const ready = client
    .batch(SCHEMA, "write")
    .then(() => addClaimColumn(client))
    .then(() => addCaseColumns(client))
    .then(() => addSeatSeenColumn(client))
    .then(() => dropLangCheck(client))
    .then(() => widenPartyChecks(client))
    .then(() => addAppealReasonColumn(client))
    .then(
      () => undefined,
      (e: unknown) => {
        globalForCases.__verdictCasesReady = undefined;
        throw e;
      },
    );
  globalForCases.__verdictCasesReady = { client, ready };
  return ready;
}

/** Adds cases.respondent_claim_nonce to tables created before it existed.
 * A concurrent process adding it first is fine. */
async function addClaimColumn(db: Db): Promise<void> {
  const info = await db.execute("PRAGMA table_info(cases)");
  if (info.rows.some((r) => String(r.name) === "respondent_claim_nonce")) return;
  try {
    await db.execute("ALTER TABLE cases ADD COLUMN respondent_claim_nonce TEXT");
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!/duplicate column name/i.test(message)) throw e;
  }
}

/** Adds case_appeals.error_reason to tables created before it existed. */
async function addAppealReasonColumn(db: Client): Promise<void> {
  const info = await db.execute("PRAGMA table_info(case_appeals)");
  if (info.rows.some((r) => String(r.name) === "error_reason")) return;
  try {
    await db.execute("ALTER TABLE case_appeals ADD COLUMN error_reason TEXT CHECK (error_reason IN ('support'))");
  } catch (e) {
    if (!/duplicate column name/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}

/** Adds case_seats.seen_at to seat tables created before it existed. */
async function addSeatSeenColumn(db: Db): Promise<void> {
  const info = await db.execute("PRAGMA table_info(case_seats)");
  if (info.rows.some((r) => String(r.name) === "seen_at")) return;
  try {
    await db.execute("ALTER TABLE case_seats ADD COLUMN seen_at TEXT");
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!/duplicate column name/i.test(message)) throw e;
  }
}

/** Columns added after the first release of the case tables (stored
 * originals, display names, removal, free cases). Every case created
 * before tier existed held a premium unit, hence the default. */
const ADDED_COLUMNS: [string, string][] = [
  ["names_visible", "INTEGER NOT NULL DEFAULT 1"],
  ["display_a_sealed", "TEXT"],
  ["display_b_sealed", "TEXT"],
  ["display_key_id", "TEXT"],
  ["removed_at", "TEXT"],
  ["removed_a_at", "TEXT"],
  ["removed_b_at", "TEXT"],
  ["tier", "TEXT NOT NULL DEFAULT 'premium' CHECK (tier IN ('free','premium'))"],
  ["sides", "INTEGER NOT NULL DEFAULT 2 CHECK (sides BETWEEN 2 AND 4)"],
  ["display_c_sealed", "TEXT"],
  ["display_d_sealed", "TEXT"],
  ["removed_c_at", "TEXT"],
  ["removed_d_at", "TEXT"],
  ["venue", "TEXT"],
  // When the 30-day wipe blanked the case's text (lib/erasure), and a flag
  // set by hand in SQL to keep the case out of it.
  ["erased_at", "TEXT"],
  ["legal_hold", "INTEGER NOT NULL DEFAULT 0"],
];

async function addCaseColumns(db: Db): Promise<void> {
  const info = await db.execute("PRAGMA table_info(cases)");
  const have = new Set(info.rows.map((r) => String(r.name)));
  for (const [name, type] of ADDED_COLUMNS) {
    if (have.has(name)) continue;
    try {
      await db.execute(`ALTER TABLE cases ADD COLUMN ${name} ${type}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!/duplicate column name/i.test(message)) throw e;
    }
  }
}

/** Tables created before the other interface languages allowed only en and
 * tr in cases.lang. SQLite cannot drop a CHECK, so the table is rebuilt once
 * from its own definition minus that CHECK, every row copied as is, and its
 * indexes recreated. The language is validated before it is stored. */
async function dropLangCheck(db: Db): Promise<void> {
  const table = await db.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cases'");
  const sql = String(table.rows[0]?.sql ?? "");
  const check = /\s*CHECK\s*\(\s*lang\s+IN\s*\(\s*'en'\s*,\s*'tr'\s*\)\s*\)/i;
  if (!check.test(sql)) return;
  const indexes = await db.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'cases' AND sql IS NOT NULL",
  );
  await db.batch(
    [
      sql.replace(check, "").replace(/^CREATE TABLE\s+(IF NOT EXISTS\s+)?"?cases"?/i, "CREATE TABLE cases_rebuild"),
      "INSERT INTO cases_rebuild SELECT * FROM cases",
      "DROP TABLE cases",
      "ALTER TABLE cases_rebuild RENAME TO cases",
      ...indexes.rows.map((r) => String(r.sql)),
    ],
    "write",
  );
}

/** Tables created when a case had two sides allowed only a and b in `party`. */
async function widenPartyChecks(db: Db): Promise<void> {
  for (const table of ["case_sides", "case_appeals", "case_evidence"]) {
    await rebuildTable(db, table, PARTY_CHECK, PARTY_CHECK_WIDE);
  }
}

/** The migrated client, for reads. */
export async function caseDb(): Promise<Db> {
  await ensureCaseTables();
  return getDb();
}

// --- Row shapes -----------------------------------------------------------------

export type CaseRow = {
  id: string;
  ownerId: string;
  /** As stored; see effectiveStatus for what readers report. */
  status: CaseStatus;
  mode: CaseMode | null;
  /** Which judges run the case's first verdict, and whether a unit is held. */
  tier: Tier;
  lang: Lang;
  inviteNonce: string;
  inviteHash: string;
  idempotencyKey: string | null;
  reservationId: string | null;
  judgingToken: string | null;
  judgingStartedAt: string | null;
  respondentIdem: string | null;
  respondentUserId: string | null;
  /** Set when side B is submitted: the respondent's claim secret is derived
   * from it (see invite.ts respondentClaim); the secret itself is never stored. */
  respondentClaimNonce: string | null;
  attempts: number;
  lastError: "quota" | "unavailable" | null;
  ownerNotified: boolean;
  expiresAt: string;
  judgedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The owner's switch: display names on the case's share pages. */
  namesVisible: boolean;
  /** Sealed display names ({"v":1,"name":...}); null = the label. */
  displayASealed: string | null;
  displayBSealed: string | null;
  /** First removal of any side: every link of the case is closed from then on. */
  removedAt: string | null;
  removedAAt: string | null;
  removedBAt: string | null;
  /** How many sides the case has: 2, or 3 or 4 when the owner asked for more.
   * A case judged on side A alone (mode one_sided) is reset to 2. */
  sides: number;
  displayCSealed: string | null;
  displayDSealed: string | null;
  removedCAt: string | null;
  removedDAt: string | null;
  /** The scene the court is set in; null for cases from before venues. */
  venue: Venue | null;
};

/** The link and respondent of side C or D. Side B's are in the cases row. */
export type InviteRow = {
  caseId: string;
  party: "c" | "d";
  inviteNonce: string;
  inviteHash: string;
  respondentIdem: string | null;
  userId: string | null;
  claimNonce: string | null;
  answeredAt: string | null;
};

/** A side taken by opening the shared link, answered or not. */
export type SeatRow = {
  caseId: string;
  party: "b" | "c" | "d";
  nonce: string;
  userId: string | null;
  openedAt: string;
  typingAt: string | null;
  /** Last request that carried this seat's claim; only idleness reads it. */
  seenAt: string | null;
};

export type SideRow = { party: PartyLetter; text: string; submittedAt: string };

export type EvidenceRow = {
  id: string;
  party: PartyLetter;
  appealId: string | null;
  seq: number;
  kind: EvidenceKind;
  transcript: string;
};

export type AppealRow = {
  id: string;
  party: PartyLetter;
  userId: string | null;
  text: string;
  status: AppealStatus;
  error: "quota" | "unavailable" | "refused" | null;
  errorReason?: "support" | null;
  reservationId: string;
  attemptToken: string;
  baseSeq: number;
  resultSeq: number | null;
  outcome: AppealOutcome | null;
  createdAt: string;
  updatedAt: string;
};

export type CaseVerdictRow = {
  seq: number;
  verdictId: string;
  appealId: string | null;
  mode: CaseMode;
  createdAt: string;
  /** Null when the stored verdict no longer parses. */
  result: VerdictResult | null;
};

export type CaseBundle = {
  row: CaseRow;
  sides: SideRow[];
  evidence: EvidenceRow[];
  appeals: AppealRow[];
  verdicts: CaseVerdictRow[];
  people: KnownPerson[];
  /** Sides C and D, when the case has them. */
  invites: InviteRow[];
  seats: SeatRow[];
};

const str = (v: unknown): string => String(v);
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export function mapCase(r: Row): CaseRow {
  return {
    id: str(r.id),
    ownerId: str(r.owner_id),
    status: str(r.status) as CaseStatus,
    mode: strOrNull(r.mode) as CaseMode | null,
    tier: str(r.tier) === "free" ? "free" : "premium",
    lang: isLang(r.lang) ? r.lang : "en",
    inviteNonce: str(r.invite_nonce),
    inviteHash: str(r.invite_hash),
    idempotencyKey: strOrNull(r.idempotency_key),
    reservationId: strOrNull(r.reservation_id),
    judgingToken: strOrNull(r.judging_token),
    judgingStartedAt: strOrNull(r.judging_started_at),
    respondentIdem: strOrNull(r.respondent_idem),
    respondentUserId: strOrNull(r.respondent_user_id),
    respondentClaimNonce: strOrNull(r.respondent_claim_nonce),
    attempts: Number(r.attempts ?? 0),
    lastError: strOrNull(r.last_error) as CaseRow["lastError"],
    ownerNotified: Number(r.owner_notified ?? 0) === 1,
    expiresAt: str(r.expires_at),
    judgedAt: strOrNull(r.judged_at),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
    namesVisible: r.names_visible == null ? true : Number(r.names_visible) === 1,
    displayASealed: strOrNull(r.display_a_sealed),
    displayBSealed: strOrNull(r.display_b_sealed),
    removedAt: strOrNull(r.removed_at),
    removedAAt: strOrNull(r.removed_a_at),
    removedBAt: strOrNull(r.removed_b_at),
    sides: r.sides == null ? 2 : Number(r.sides),
    displayCSealed: strOrNull(r.display_c_sealed),
    displayDSealed: strOrNull(r.display_d_sealed),
    removedCAt: strOrNull(r.removed_c_at),
    removedDAt: strOrNull(r.removed_d_at),
    venue: parseVenue(r.venue),
  };
}

function mapInvite(r: Row): InviteRow {
  return {
    caseId: str(r.case_id),
    party: str(r.party) as "c" | "d",
    inviteNonce: str(r.invite_nonce),
    inviteHash: str(r.invite_hash),
    respondentIdem: strOrNull(r.respondent_idem),
    userId: strOrNull(r.user_id),
    claimNonce: strOrNull(r.claim_nonce),
    answeredAt: strOrNull(r.answered_at),
  };
}

function mapSeat(r: Row): SeatRow {
  return {
    caseId: str(r.case_id),
    party: str(r.party) as SeatRow["party"],
    nonce: str(r.nonce),
    userId: strOrNull(r.user_id),
    openedAt: str(r.opened_at),
    typingAt: strOrNull(r.typing_at),
    seenAt: strOrNull(r.seen_at),
  };
}

function mapAppeal(r: Row): AppealRow {
  return {
    id: str(r.id),
    party: str(r.party) as PartyLetter,
    userId: strOrNull(r.user_id),
    text: str(r.text),
    status: str(r.status) as AppealStatus,
    error: strOrNull(r.error) as AppealRow["error"],
    errorReason: r.error_reason === "support" ? "support" : null,
    reservationId: str(r.reservation_id),
    attemptToken: str(r.attempt_token),
    baseSeq: Number(r.base_seq),
    resultSeq: r.result_seq == null ? null : Number(r.result_seq),
    outcome: strOrNull(r.outcome) as AppealOutcome | null,
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

// --- Reads ----------------------------------------------------------------------

export async function getCase(id: string): Promise<CaseRow | null> {
  const db = await caseDb();
  const rs = await db.execute({ sql: "SELECT * FROM cases WHERE id = ?", args: [id] });
  return rs.rows[0] ? mapCase(rs.rows[0]) : null;
}

export async function getCaseByInviteHash(hash: string): Promise<CaseRow | null> {
  const db = await caseDb();
  const rs = await db.execute({ sql: "SELECT * FROM cases WHERE invite_hash = ?", args: [hash] });
  return rs.rows[0] ? mapCase(rs.rows[0]) : null;
}

/** The case behind an invite link. The case's own link is the shared one
 * (`shared`; the side comes from whoever opens it, B until someone else
 * holds it). Any other is an older per-side link, a row of case_invites,
 * that keeps its side. */
export async function getCaseByAnyInviteHash(
  hash: string,
): Promise<{ row: CaseRow; party: "b" | "c" | "d"; shared: boolean; retired: boolean } | null> {
  const db = await caseDb();
  const own = await getCaseByInviteHash(hash);
  if (own) return { row: own, party: "b", shared: true, retired: false };
  const rs = await db.execute({ sql: "SELECT case_id, party FROM case_invites WHERE invite_hash = ?", args: [hash] });
  if (rs.rows[0]) {
    const row = await getCase(str(rs.rows[0].case_id));
    return row ? { row, party: str(rs.rows[0].party) as "c" | "d", shared: false, retired: false } : null;
  }
  const old = await db.execute({ sql: "SELECT case_id FROM case_retired_links WHERE invite_hash = ?", args: [hash] });
  if (!old.rows[0]) return null;
  const row = await getCase(str(old.rows[0].case_id));
  return row ? { row, party: "b", shared: true, retired: true } : null;
}

export async function getInvites(caseId: string): Promise<InviteRow[]> {
  const db = await caseDb();
  const rs = await db.execute({ sql: "SELECT * FROM case_invites WHERE case_id = ? ORDER BY party", args: [caseId] });
  return rs.rows.map(mapInvite);
}

export async function getSeats(caseId: string): Promise<SeatRow[]> {
  const db = await caseDb();
  const rs = await db.execute({ sql: "SELECT * FROM case_seats WHERE case_id = ? ORDER BY party", args: [caseId] });
  return rs.rows.map(mapSeat);
}

/** Who answered for `party` and how they are bound. Side B's live in the
 * case row (every case before side C existed), C and D's in case_invites. */
export type Respondent = { idem: string | null; userId: string | null; claimNonce: string | null };

export function respondentOf(row: CaseRow, invites: readonly InviteRow[], party: PartyLetter): Respondent {
  if (party === "b") return { idem: row.respondentIdem, userId: row.respondentUserId, claimNonce: row.respondentClaimNonce };
  const inv = invites.find((i) => i.party === party);
  return { idem: inv?.respondentIdem ?? null, userId: inv?.userId ?? null, claimNonce: inv?.claimNonce ?? null };
}

export async function getCaseByOwnerKey(ownerId: string, key: string): Promise<CaseRow | null> {
  const db = await caseDb();
  const rs = await db.execute({
    sql: "SELECT * FROM cases WHERE owner_id = ? AND idempotency_key = ?",
    args: [ownerId, key],
  });
  return rs.rows[0] ? mapCase(rs.rows[0]) : null;
}

export async function getAppeal(caseId: string, party: PartyLetter): Promise<AppealRow | null> {
  const db = await caseDb();
  const rs = await db.execute({
    sql: "SELECT * FROM case_appeals WHERE case_id = ? AND party = ?",
    args: [caseId, party],
  });
  return rs.rows[0] ? mapAppeal(rs.rows[0]) : null;
}

export async function hasSide(caseId: string, party: PartyLetter): Promise<boolean> {
  const db = await caseDb();
  const rs = await db.execute({ sql: "SELECT 1 FROM case_sides WHERE case_id = ? AND party = ?", args: [caseId, party] });
  return rs.rows.length > 0;
}

/** Everything about one case, in parallel reads. */
export async function loadCaseBundle(row: CaseRow): Promise<CaseBundle> {
  const db = await caseDb();
  const id = row.id;
  const [sides, evidence, appeals, verdicts, people, invites, seats] = await Promise.all([
    db.execute({ sql: "SELECT party, text, submitted_at FROM case_sides WHERE case_id = ? ORDER BY party", args: [id] }),
    db.execute({
      sql: `SELECT id, party, appeal_id, seq, kind, transcript FROM case_evidence
            WHERE case_id = ? ORDER BY party, appeal_id, seq`,
      args: [id],
    }),
    db.execute({ sql: "SELECT * FROM case_appeals WHERE case_id = ? ORDER BY created_at, id", args: [id] }),
    db.execute({
      sql: `SELECT cv.seq, cv.verdict_id, cv.appeal_id, cv.mode, cv.created_at, v.result
            FROM case_verdicts cv LEFT JOIN verdicts v ON v.id = cv.verdict_id
            WHERE cv.case_id = ? ORDER BY cv.seq`,
      args: [id],
    }),
    db.execute({ sql: "SELECT name_key, label FROM case_people WHERE case_id = ?", args: [id] }),
    db.execute({ sql: "SELECT * FROM case_invites WHERE case_id = ? ORDER BY party", args: [id] }),
    db.execute({ sql: "SELECT * FROM case_seats WHERE case_id = ? ORDER BY party", args: [id] }),
  ]);
  return {
    row,
    sides: sides.rows.map((r) => ({
      party: str(r.party) as PartyLetter,
      text: str(r.text),
      submittedAt: str(r.submitted_at),
    })),
    evidence: evidence.rows.map((r) => ({
      id: str(r.id),
      party: str(r.party) as PartyLetter,
      appealId: strOrNull(r.appeal_id),
      seq: Number(r.seq),
      kind: str(r.kind) as EvidenceKind,
      transcript: str(r.transcript),
    })),
    appeals: appeals.rows.map(mapAppeal),
    verdicts: verdicts.rows.map((r) => {
      const parsed = r.result == null ? null : VerdictResult.safeParse(parseJson<unknown>(r.result, null));
      return {
        seq: Number(r.seq),
        verdictId: str(r.verdict_id),
        appealId: strOrNull(r.appeal_id),
        mode: str(r.mode) as CaseMode,
        createdAt: str(r.created_at),
        result: parsed?.success ? parsed.data : null,
      };
    }),
    people: people.rows.map((r) => ({ key: str(r.name_key), label: str(r.label) })),
    invites: invites.rows.map(mapInvite),
    seats: seats.rows.map(mapSeat),
  };
}

/** The owner's cases still waiting on someone, with who answered and who
 * took a seat, for the live states. */
export async function listWaitingCases(
  ownerId: string,
  nowIso: string,
  limit: number,
): Promise<{ row: CaseRow; sides: { party: PartyLetter }[]; seats: SeatRow[] }[]> {
  const db = await caseDb();
  const rs = await db.execute({
    sql: `SELECT * FROM cases WHERE owner_id = ? AND status = 'awaiting_respondent' AND expires_at > ?
            AND removed_at IS NULL AND mode IS NOT 'one_sided'
          ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [ownerId, nowIso, limit],
  });
  const rows = rs.rows.map(mapCase);
  if (rows.length === 0) return [];
  const ids = [jsonList(rows.map((r) => r.id))];
  const [sides, seats] = await Promise.all([
    db.execute({ sql: `SELECT case_id, party FROM case_sides WHERE case_id IN ${IN_LIST}`, args: ids }),
    db.execute({ sql: `SELECT * FROM case_seats WHERE case_id IN ${IN_LIST}`, args: ids }),
  ]);
  return rows.map((row) => ({
    row,
    sides: sides.rows.filter((r) => str(r.case_id) === row.id).map((r) => ({ party: str(r.party) as PartyLetter })),
    seats: seats.rows.filter((r) => str(r.case_id) === row.id).map(mapSeat),
  }));
}

export type CaseListRow = CaseRow & {
  respondentAnswered: boolean;
  latestResult: VerdictResult | null;
  /** The start of the owner's anonymized side (list titles before a verdict). */
  sideAStart: string | null;
};

/** The owner's cases, newest first, with the latest verdict of each. */
export async function listOwnerCases(
  ownerId: string,
  limit: number,
  before: string | null,
  manySides = true,
): Promise<CaseListRow[]> {
  const db = await caseDb();
  const rs = await db.execute({
    sql: `SELECT c.*,
            EXISTS (SELECT 1 FROM case_sides s WHERE s.case_id = c.id AND s.party = 'b') AS answered,
            (SELECT v.result FROM case_verdicts cv JOIN verdicts v ON v.id = cv.verdict_id
             WHERE cv.case_id = c.id ORDER BY cv.seq DESC LIMIT 1) AS latest,
            (SELECT substr(s.text, 1, 200) FROM case_sides s WHERE s.case_id = c.id AND s.party = 'a') AS side_a_start
          FROM cases c
          WHERE c.owner_id = ? AND (? IS NULL OR c.created_at < ?) AND (? = 1 OR c.sides <= 2)
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT ?`,
    args: [ownerId, before, before, manySides ? 1 : 0, limit],
  });
  return rs.rows.map((r) => {
    const parsed = r.latest == null ? null : VerdictResult.safeParse(parseJson<unknown>(r.latest, null));
    return {
      ...mapCase(r),
      respondentAnswered: Number(r.answered) === 1,
      latestResult: parsed?.success ? parsed.data : null,
      sideAStart: strOrNull(r.side_a_start),
    };
  });
}
