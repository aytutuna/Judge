import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** wrangler.jsonc without its // comments. */
function config(): {
  observability?: unknown;
  vars?: Record<string, string>;
  env?: Record<string, { observability?: unknown; routes?: unknown[]; vars?: Record<string, string> }>;
} {
  const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
}

describe("wrangler.jsonc", () => {
  it("keeps invocation logs off in every environment: they would store every URL, link tokens and IPs", () => {
    const c = config();
    const all = [c.observability, ...Object.values(c.env ?? {}).map((e) => e.observability)];
    expect(all.length).toBeGreaterThan(1);
    for (const o of all) expect(o).toEqual({ enabled: true, logs: { invocation_logs: false } });
  });

  it("lists the flags main reads, so a deploy keeps them", () => {
    const c = config();
    for (const v of [c.vars, c.env?.staging?.vars]) {
      for (const k of ["PUSH_ENABLED", "STRIPE_TAX_ENABLED", "STRIPE_MANAGED_PAYMENTS", "STRIPE_PRICE_KEY_PREFIX", "STRIPE_TEST_GRANTS"]) {
        expect(v?.[k], k).toBeDefined();
      }
    }
    expect(c.vars?.STRIPE_TEST_GRANTS).toBe("0");
    expect(c.vars?.PUSH_ENABLED).toBe("1");
  });

  it("keeps the production routes off staging and smoke, which would inherit them", () => {
    const c = config();
    for (const name of ["staging", "smoke"]) expect(c.env?.[name]?.routes, name).toEqual([]);
  });

  it("keeps next/server out of the modules the Worker entry loads at start", () => {
    for (const f of ["alert", "signals", "ntfy"]) {
      const src = readFileSync(new URL(`../lib/${f}.ts`, import.meta.url), "utf8");
      expect(src, f).not.toMatch(/from\s+["'](next\/server|\.\/background)["']/);
    }
  });
});
