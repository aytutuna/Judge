/**
 * Signed JWTs for the providers and the short-lived token that comes of
 * them. The token is kept in push_state so every process (and, later, every
 * isolate) reuses one instead of minting its own: Apple refuses a refresh
 * more often than every 20 minutes. The refresh is a compare-and-set on
 * issued_at; the drain that loses the race uses the winner's token. Server
 * only; the signing keys never reach the database.
 */

import { entitlementWriteBatch } from "@/lib/entitlements";
import { getDb } from "@/lib/db";
import { ensurePushTables } from "./db";

export const TOKEN_REUSE_MS = 45 * 60_000;
/** Apple answers a refresh sooner than every 20 minutes with 429; keep clear of that. */
export const MIN_REFRESH_MS = 25 * 60_000;

const b64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");

/** The DER bytes of a PKCS8 PEM; keys set through an env file may carry literal \n. */
function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  return Uint8Array.from(Buffer.from(body, "base64"));
}

export type JwtAlg = "ES256" | "RS256";

/** header.claims.signature, signed with the PKCS8 PEM key. ES256 comes out as raw r||s, as a JWT wants. */
export async function signJwt(alg: JwtAlg, pem: string, header: Record<string, string>, claims: Record<string, string | number>): Promise<string> {
  const params = alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(pem), params, false, ["sign"]);
  const enc = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const input = `${enc({ alg, typ: "JWT", ...header })}.${enc(claims)}`;
  const sig = await crypto.subtle.sign(alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : params, key, new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

function jwtKid(jwt: string): string | undefined {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[0], "base64url").toString("utf8")).kid;
  } catch {
    return undefined;
  }
}

async function readState(name: string): Promise<{ value: string; issuedAt: string } | null> {
  const rs = await (await getDb()).execute({ sql: "SELECT value, issued_at FROM push_state WHERE name = ?", args: [name] });
  const r = rs.rows[0];
  return r ? { value: String(r.value), issuedAt: String(r.issued_at) } : null;
}

/**
 * The provider token for `name`: the stored one while it is younger than
 * TOKEN_REUSE_MS, otherwise a new one from `mint`. `stale` names a token the
 * provider just refused; it is replaced even when young, unless another drain
 * already did. With `minRefreshMs`, a refused token younger than that stays:
 * the caller gets it back and treats the refusal as its own, unless `kid`
 * is given and the stored token was signed with another key (a rotated key).
 */
export async function providerToken(name: string, mint: () => Promise<string>, now: Date = new Date(), stale?: string, minRefreshMs = 0, kid?: string): Promise<string> {
  await ensurePushTables();
  const cur = await readState(name);
  const young = cur && now.getTime() - Date.parse(cur.issuedAt) < TOKEN_REUSE_MS;
  if (cur && young && cur.value !== stale) return cur.value;
  if (cur && cur.value === stale && now.getTime() - Date.parse(cur.issuedAt) < minRefreshMs && (!kid || jwtKid(cur.value) === kid)) return cur.value;
  const value = await mint();
  const issuedAt = now.toISOString();
  const [rs] = await entitlementWriteBatch([
    cur
      ? { sql: "UPDATE push_state SET value = ?, issued_at = ? WHERE name = ? AND issued_at = ?", args: [value, issuedAt, name, cur.issuedAt] }
      : { sql: "INSERT OR IGNORE INTO push_state (name, value, issued_at) VALUES (?, ?, ?)", args: [name, value, issuedAt] },
  ]);
  if (rs.rowsAffected === 1) return value;
  return (await readState(name))?.value ?? value;
}
