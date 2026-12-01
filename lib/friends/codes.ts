/**
 * Friend codes: one live code per account, shown once, stored only as a keyed
 * hash. A code lasts until a new one is made or it is revoked, like a profile
 * link. Redeeming one (a request the owner approves) comes with the requests.
 * Server only.
 */

import { createHmac, randomBytes, randomInt } from "node:crypto";
import { derivedSecret } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { entitlementWriteBatch } from "@/lib/entitlements";
import { CODE_ALPHABET, CODE_LENGTH, CODE_NO_EXPIRY } from "./constants";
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

/** Makes the account's one live code, revoking the earlier one. The code is returned once; only its hash is kept. */
export async function createCode(userId: string, now: Date = new Date()): Promise<{ code: string } | null> {
  await ensureFriendTables();
  const nowIso = now.toISOString();
  for (let tries = 0; tries < 3; tries++) {
    const code = newCode();
    const hash = codeHash(code);
    if (!hash) return null;
    try {
      await entitlementWriteBatch([
        { sql: "UPDATE friend_codes SET revoked_at = ? WHERE owner_id = ? AND revoked_at IS NULL", args: [nowIso, userId] },
        {
          sql: "INSERT INTO friend_codes (id, owner_id, hash, expires_at, max_uses, uses, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)",
          args: [randomBytes(9).toString("base64url"), userId, hash, CODE_NO_EXPIRY, nowIso],
        },
      ]);
      return { code };
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  return null;
}

/** Whether the account has a live (not revoked) code. */
export async function liveCode(userId: string): Promise<boolean> {
  await ensureFriendTables();
  const rs = await (await getDb()).execute({
    sql: "SELECT 1 FROM friend_codes WHERE owner_id = ? AND revoked_at IS NULL",
    args: [userId],
  });
  return rs.rows.length > 0;
}

export async function revokeCode(userId: string, now: Date = new Date()): Promise<void> {
  await ensureFriendTables();
  await entitlementWriteBatch([
    { sql: "UPDATE friend_codes SET revoked_at = ? WHERE owner_id = ? AND revoked_at IS NULL", args: [now.toISOString(), userId] },
  ]);
}

/** A live (not revoked) code and the profile behind it, or null for any other reason. */
export async function liveCodeOf(raw: string): Promise<{ id: string; owner: Profile } | null> {
  await ensureFriendTables();
  const hash = codeHash(normalizeCode(raw));
  if (!hash) return null;
  const rs = await (await getDb()).execute({
    sql: `SELECT p.*, c.id AS code_id FROM friend_codes c JOIN friend_profiles p ON p.user_id = c.owner_id
          WHERE c.hash = ? AND c.revoked_at IS NULL`,
    args: [hash],
  });
  return rs.rows[0] ? { id: String(rs.rows[0].code_id), owner: mapProfile(rs.rows[0]) } : null;
}

export async function ownerOfCode(raw: string): Promise<Profile | null> {
  return (await liveCodeOf(raw))?.owner ?? null;
}

