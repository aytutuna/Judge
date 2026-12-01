import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "judge-push-token-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const { getDb } = await import("../lib/db");
const { providerToken, signJwt, TOKEN_REUSE_MS } = await import("../lib/push/token");

afterAll(() => {
  const g = globalThis as unknown as { __verdictLibsql?: { close(): void } };
  g.__verdictLibsql?.close();
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the OS temp cleaner.
  }
});

const pemOf = (der: ArrayBuffer) => `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64").replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----`;
const parts = (jwt: string) => jwt.split(".");
const decode = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

describe("signJwt", () => {
  it("signs ES256 as raw r||s that the public key verifies", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pem = pemOf(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const jwt = await signJwt("ES256", pem, { kid: "KEYID" }, { iss: "TEAM", iat: 1 });
    const [h, c, s] = parts(jwt);
    expect(decode(h)).toEqual({ alg: "ES256", typ: "JWT", kid: "KEYID" });
    expect(decode(c)).toEqual({ iss: "TEAM", iat: 1 });
    const sig = Buffer.from(s, "base64url");
    expect(sig.length).toBe(64);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, sig, new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });

  it("signs RS256 and accepts a key written with literal \n", async () => {
    const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    const pem = pemOf(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).replace(/\n/g, "\\n");
    const jwt = await signJwt("RS256", pem, {}, { iss: "svc@example.org", exp: 2 });
    const [h, c, s] = parts(jwt);
    expect(decode(h).alg).toBe("RS256");
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});

describe("providerToken", () => {
  const T0 = new Date("2026-12-01T10:00:00Z");
  const later = (ms: number) => new Date(T0.getTime() + ms);

  it("mints once and reuses the token for 45 minutes", async () => {
    let minted = 0;
    const mint = async () => `tok-${++minted}`;
    expect(await providerToken("reuse", mint, T0)).toBe("tok-1");
    expect(await providerToken("reuse", mint, later(TOKEN_REUSE_MS - 1000))).toBe("tok-1");
    expect(minted).toBe(1);
    expect(await providerToken("reuse", mint, later(TOKEN_REUSE_MS + 1000))).toBe("tok-2");
    expect(minted).toBe(2);
  });

  it("two drains racing on an empty or stale row end up with the same token and one row", async () => {
    for (const name of ["race-empty", "race-stale"]) {
      if (name === "race-stale") await providerToken(name, async () => "old", T0);
      const now = name === "race-stale" ? later(TOKEN_REUSE_MS + 1000) : T0;
      let minted = 0;
      const slow = (label: string) => async () => {
        minted += 1;
        await new Promise((r) => setTimeout(r, 20));
        return `${label}-${minted}`;
      };
      const [a, b] = await Promise.all([providerToken(name, slow("a"), now), providerToken(name, slow("b"), now)]);
      expect(minted).toBe(2);
      expect(a).toBe(b);
      const rs = await (await getDb()).execute({ sql: "SELECT value FROM push_state WHERE name = ?", args: [name] });
      expect(rs.rows.length).toBe(1);
      expect(String(rs.rows[0].value)).toBe(a);
    }
  });

  it("replaces a token the provider refused, but not one another drain already replaced", async () => {
    let minted = 0;
    const mint = async () => `fresh-${++minted}`;
    const first = await providerToken("refused", mint, T0);
    const second = await providerToken("refused", mint, later(1000), first);
    expect(second).not.toBe(first);
    const third = await providerToken("refused", mint, later(2000), first);
    expect(third).toBe(second);
    expect(minted).toBe(2);
  });
});
