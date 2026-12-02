/** Every /api call the site makes, answered from the shared fixtures. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "playwright-core";
import type { Job } from "./web-shots-states";

export type Fixtures = {
  verdictResponses: Record<string, { id: string; result: unknown; name_map?: unknown }>;
  manySidedResponses: Record<string, { id: string; result: unknown; name_map?: unknown }>;
  translateResponse: { id: string; lang: string; result: unknown };
  config: Record<string, Record<string, unknown> & { pricing: Record<string, unknown>; features: Record<string, unknown> }>;
  me: Record<string, Record<string, unknown>>;
  clarifyResponse: Record<string, unknown>;
  evidenceResponse: { items: unknown[] };
  premiumVerdictResponse: Record<string, unknown>;
  cases: { views: Record<string, Record<string, unknown>>; list: unknown; createResponse: unknown };
  history: unknown;
  errorBodies: { body: unknown; status: number }[];
};

export const fixtures = JSON.parse(
  readFileSync(join(__dirname, "..", "mobile", "shared", "fixtures", "verdicts.json"), "utf8"),
) as Fixtures;

export type Reply = { status?: number; body?: unknown; delayMs?: number };
/** Returns a reply, or undefined to fall through to the next handler. */
export type Handler = (method: string, path: string, query: URLSearchParams, body: unknown) => Reply | undefined | Promise<Reply | undefined>;

const NOT_FOUND: Reply = { status: 404, body: { error: "Not found.", code: "not_found" } };

export async function installMocks(page: Page, job: Job, unmocked: string[]): Promise<void> {
  const handlers = job.api ?? [];
  await page.route("**/api/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (!url.hostname.match(/^(127\.0\.0\.1|localhost)$/)) return route.abort();
    const method = req.method();
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }
    let reply: Reply | undefined;
    for (const h of handlers) {
      reply = await h(method, url.pathname, url.searchParams, body);
      if (reply) break;
    }
    if (!reply) reply = defaults(method, url.pathname, job);
    if (!reply) {
      unmocked.push(`${method} ${url.pathname}`);
      reply = NOT_FOUND;
    }
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    await route.fulfill({
      status: reply.status ?? 200,
      contentType: "application/json",
      body: JSON.stringify(reply.body ?? {}),
    });
  });
  // Everything that is not the site itself stays off the network, except the font CDN the site already uses.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => {
    const host = new URL(route.request().url()).hostname;
    return /(^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(host) ? route.continue() : route.abort();
  });
}

function defaults(method: string, path: string, job: Job): Reply | undefined {
  if (method === "GET" && path === "/api/v1/config") return { body: job.config };
  if (method === "GET" && path === "/api/v1/me") return { body: job.me };
  if (path === "/api/v1/events") return { body: { ok: true } };
  if (method === "POST" && path === "/api/v1/clarify") return { body: fixtures.clarifyResponse.none };
  if (method === "GET" && path === "/api/v1/me/consent") return { body: { state: "off", ask: false } };
  if (method === "GET" && path === "/api/v1/me/billing") return { body: { plan: null, credits: 0 } };
  if (method === "GET" && path === "/api/v1/me/history") return job.me.user ? { body: fixtures.history } : { status: 401, body: { error: "Sign in first.", code: "signin_required" } };
  if (method === "GET" && path === "/api/v1/cases/live") return { body: { cases: [] } };
  // Reads the pages try and are happy to see missing: the writer's copy, stored originals, a ready verdict and a stored translation.
  if (method === "GET" && /^\/api\/v1\/(verdicts\/[^/]+(\/mine)?|cases\/[^/]+\/originals)$/.test(path)) return NOT_FOUND;
  if (method === "POST" && /^\/api\/verdict\/[^/]+\/translate$/.test(path)) return NOT_FOUND;
  if (method === "GET" && path === "/api/v1/me/age") return { body: {} };
  if (path.startsWith("/api/auth/get-session")) return { body: null };
  return undefined;
}
