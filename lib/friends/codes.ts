/**
 * Friend codes: one live code per account, shown once, stored only as a keyed
 * hash. Redeeming one (a request the owner approves) comes with the requests.
 * Server only.
 */

import { createHmac, randomBytes, randomInt } from "node:crypto";
import { derivedSecret } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { CODE_ALPHABET, CODE_DAYS, CODE_LENGTH, CODE_USES, DAY_MS } from "./constants";
import { ensureFriendTables, isUnique, mapProfile, type Profile } from "./db";

/** Only the keyed hash of a code is stored. Null when accounts are not configured. */
function codeHash(code: string): string | null {
  const key = derivedSecret("friend-code");
  return key && createHmac("sha256", key).update(code).digest("hex");
}

/** The code as typed or pasted: upper case, no dash or spaces. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "");
}

export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

function newCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export type CodeView = { expiresAt: string; usesLeft: number };

/** Makes the account's one live code, revoking the earlier one. The code is returned once; only its hash is kept. */
export async function createCode(userId: string, now: Date = new Date()): Promise<(CodeView & { code: string }) | null> {
  await ensureFriendTables();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + CODE_DAYS * DAY_MS).toISOString();
  for (let tries = 0; tries < 3; tries++) {
    const code = newCode();
    const hash = codeHash(code);
    if (!hash) return null;
    try {
      await entitlementWriteBatch([
        { sql: "UPDATE friend_codes SET revoked_at = ? WHERE owner_id = ? AND revoked_at IS NULL", args: [nowIso, userId] },
        {
          sql: "INSERT INTO friend_codes (id, owner_id, hash, expires_at, max_uses, uses, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
          args: [randomBytes(9).toString("base64url"), userId, hash, expiresAt, CODE_USES, nowIso],
        },
      ]);
      return { code, expiresAt, usesLeft: CODE_USES };
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  return null;
}

/** The account's live code (not revoked, not expired), without the code itself. */
export async function liveCode(userId: string, now: Date = new Date()): Promise<CodeView | null> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT expires_at, max_uses, uses FROM friend_codes WHERE owner_id = ? AND revoked_at IS NULL AND expires_at > ?",
    args: [userId, now.toISOString()],
  });
  const r = rs.rows[0];
  return r ? { expiresAt: String(r.expires_at), usesLeft: Math.max(0, Number(r.max_uses) - Number(r.uses)) } : null;
}

export async function revokeCode(userId: string, now: Date = new Date()): Promise<void> {
  await ensureFriendTables();
  await entitlementWriteBatch([
    { sql: "UPDATE friend_codes SET revoked_at = ? WHERE owner_id = ? AND revoked_at IS NULL", args: [now.toISOString(), userId] },
  ]);
}

/** A live code (not revoked, not expired, uses left) and the profile behind it, or null for any other reason. */
/** A full code stays live for an account that already used it, so its own repeat answers as before. */
export async function liveCodeOf(raw: string, userId: string, now: Date = new Date()): Promise<{ id: string; owner: Profile } | null> {
  await ensureFriendTables();
  const hash = codeHash(normalizeCode(raw));
  if (!hash) return null;
  const rs = await (await getDb()).execute({
    sql: `SELECT p.*, c.id AS code_id FROM friend_codes c JOIN friend_profiles p ON p.user_id = c.owner_id
          WHERE c.hash = ? AND c.revoked_at IS NULL AND c.expires_at > ?
            AND (c.uses < c.max_uses OR EXISTS (SELECT 1 FROM friend_code_uses u WHERE u.code_id = c.id AND u.user_id = ?))`,
    args: [hash, now.toISOString(), userId],
  });
  return rs.rows[0] ? { id: String(rs.rows[0].code_id), owner: mapProfile(rs.rows[0]) } : null;
}

export async function ownerOfCode(raw: string, userId: string, now: Date = new Date()): Promise<Profile | null> {
  return (await liveCodeOf(raw, userId, now))?.owner ?? null;
}

