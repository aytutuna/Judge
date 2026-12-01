/**
 * Thin wrapper over the official Anthropic SDK: structured-JSON calls.
 * Model output is constrained to a JSON schema (output_config.format) so it
 * always parses; callers still validate the shape with zod.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import Anthropic from "@anthropic-ai/sdk";
import { alertSentry } from "./alert";
import { signal } from "./signals";

export const JUDGE_MODEL = process.env.CLAUDE_MODEL ?? "claude-haiku-5-5";
/** Model for anonymization. Same model by default — the call is cheap
 * either way and runs at low effort; override to split them. */
export const LITE_MODEL = process.env.CLAUDE_MODEL_LITE ?? "claude-haiku-5-5";

/** Thinking is adaptive (on by default) and counts toward this cap, so it
 * needs headroom beyond the JSON itself. Non-streaming calls stay well under
 * the SDK's long-request threshold at this size. */
const MAX_TOKENS = 16_000;

/** Default end-to-end budget per call, SDK retries included. A non-streaming
 * response arrives only once generation is done, so this has to cover a full
 * MAX_TOKENS generation (~110s at the ~145 tok/s observed). Enforced with an
 * abort signal, which the SDK never retries — unlike its own per-attempt
 * timeout, which would resend the same slow request. */
const CALL_TIMEOUT_MS = 120_000;

export type Effort = "low" | "medium" | "high";
const EFFORTS: readonly Effort[] = ["low", "medium", "high"];

export function hasApiKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/** Default depth for judge and trial calls; JUDGE_EFFORT overrides it. */
function defaultEffort(): Effort {
  const env = process.env.JUDGE_EFFORT as Effort | undefined;
  return env && EFFORTS.includes(env) ? env : "medium";
}

/** The effort a call without an explicit `effort` gets (JUDGE_EFFORT, else
 * "medium"), for callers that need to name it. */
export function defaultJudgeEffort(): Effort {
  return defaultEffort();
}

/** Token and search totals of the calls made inside one withUsageMeter run,
 * overall and per model. Counts only, never content. `input` is the part
 * of the prompt that was neither read from nor written to the prompt cache;
 * those two have their own counts. */
export type ModelUsage = {
  calls: number;
  input: number;
  output: number;
  searches: number;
  cacheRead: number;
  cacheWrite: number;
};
export type UsageTotals = ModelUsage & { byModel: Record<string, ModelUsage> };

const usageMeter = new AsyncLocalStorage<UsageTotals>();

/** Added to the system prompt of every call made inside withChildSafety(true).
 * The provider's own child-safety prompt is not published, so this is ours:
 * change it here if they hand one out. */
export const CHILD_SAFETY_PROMPT = `One or more of the people in this dispute may be a teenager aged 13 to 17. Keep everything you write suitable for a teenager. Never include sexual content, graphic violence, or encouragement of self-harm, drugs, alcohol or dangerous acts. Do not ask for or repeat personal details such as an address, school, phone number or full name. Stay kind and measured, never mocking, and do not treat anyone as an adult. If the text describes abuse, self-harm, danger, or anything much bigger than an ordinary argument, do not pick a winner over it: say plainly that this is bigger than a verdict and that talking to a trusted adult or a local helpline would help.`;

const childSafety = new AsyncLocalStorage<boolean>();

/** Runs `fn` so that every model call inside it (parallel branches and
 * background work started from it too) carries CHILD_SAFETY_PROMPT when
 * `on`. */
export function withChildSafety<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
  return childSafety.run(on, fn);
}

/** Whether the current call chain runs inside withChildSafety(true). */
export function childSafetyOn(): boolean {
  return childSafety.getStore() === true;
}

export function emptyModelUsage(): ModelUsage {
  return { calls: 0, input: 0, output: 0, searches: 0, cacheRead: 0, cacheWrite: 0 };
}

export function emptyUsage(): UsageTotals {
  return { ...emptyModelUsage(), byModel: {} };
}

/** Adds one response's usage to `into`. */
export function addUsage(into: ModelUsage, u: Omit<ModelUsage, "calls">): void {
  into.calls += 1;
  into.input += u.input;
  into.output += u.output;
  into.searches += u.searches;
  into.cacheRead += u.cacheRead;
  into.cacheWrite += u.cacheWrite;
}

/** Records one response's usage on the active meter, if there is one. */
function meter(model: string, u: Omit<ModelUsage, "calls">): void {
  const totals = usageMeter.getStore();
  if (!totals) return;
  addUsage(totals, u);
  addUsage((totals.byModel[model] ??= emptyModelUsage()), u);
}

/** The cache counts of a response's usage (absent on a model or proxy that
 * does not report them). */
function cacheCounts(u: Anthropic.Usage): { cacheRead: number; cacheWrite: number } {
  return { cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
}

/** Prompts shorter than this many characters are sent without a cache
 * breakpoint: the models' cache minimum is 512 tokens (1024 or 4096 on the
 * older ones) and a shorter prompt is silently not cached, so the mark would
 * only look like caching. About 4 characters a token in English. */
const MIN_CACHE_CHARS = 2600;

/** The system prompt as the API gets it. `tail` is what differs between
 * requests that should share a cache entry (a seat's reading order, the
 * teen note); it follows the cached part. A prompt too short to cache stays
 * a plain string. */
function systemParam(system: string, tail?: string, mark = true): string | Anthropic.TextBlockParam[] {
  const extra = [tail, childSafetyOn() ? CHILD_SAFETY_PROMPT : ""].filter(Boolean).join("\n\n");
  if (system.length < MIN_CACHE_CHARS) return extra ? `${system}\n\n${extra}` : system;
  const blocks: Anthropic.TextBlockParam[] = [
    mark ? { type: "text", text: system, cache_control: { type: "ephemeral" } } : { type: "text", text: system },
  ];
  if (extra) blocks.push({ type: "text", text: extra });
  return blocks;
}

/** Runs `fn` and totals the usage of every Claude call it makes (including
 * calls in parallel branches). Calls outside a meter are not counted. */
export async function withUsageMeter<T>(fn: () => Promise<T>): Promise<{ value: T; usage: UsageTotals }> {
  const usage = emptyUsage();
  const value = await usageMeter.run(usage, fn);
  return { value, usage };
}

/** One image for a vision call (base64, no data: prefix). The media type
 * must come from the sniffed bytes, never from the client. */
export type ClaudeImage = {
  mediaType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  data: string;
};

export type ClaudeJsonCall = {
  system: string;
  user: string;
  /** Images placed before the user text. Absent or empty: the request is
   * exactly the text-only one. */
  images?: ClaudeImage[];
  /** Appended after `system`, outside the cached part: what differs
   * between requests that share `system`. */
  systemTail?: string;
  /** False sends the same request without the cache mark. Of several calls
   * started together with one system prompt, only one should write the
   * cache: none of them can read what the others write. */
  cache?: boolean;
  /** Compact schema (see toClaudeSchema): JSON Schema plus `nullable: true`. */
  schema: Record<string, unknown>;
  /** Thinking depth and token spend. Defaults to JUDGE_EFFORT, else "medium".
   * There is no temperature: the model rejects non-default sampling params. */
  effort?: Effort;
  model?: string;
  /** End-to-end budget for this call. Defaults to CALL_TIMEOUT_MS. */
  timeoutMs?: number;
};

export type ClaudeJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; blocked: true; reason: string }
  | { ok: false; blocked: false; error: string };

type Schema = Record<string, unknown>;

function isSchema(value: unknown): value is Schema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Compact schema -> structured-outputs JSON Schema. Every object gets
 * `additionalProperties: false` (required by the API) and `nullable: true`
 * becomes `anyOf: [<schema>, {type: "null"}]`. Property declaration order is
 * preserved — lib/judge.ts depends on it. Pure: never mutates the input.
 */
export function toClaudeSchema(schema: Schema): Schema {
  const { nullable, ...rest } = schema;
  const out: Schema = {};
  for (const [key, value] of Object.entries(rest)) {
    if (key === "properties" && isSchema(value)) {
      const props: Schema = {};
      for (const [name, sub] of Object.entries(value)) {
        props[name] = isSchema(sub) ? toClaudeSchema(sub) : sub;
      }
      out.properties = props;
    } else if (key === "items" && isSchema(value)) {
      out.items = toClaudeSchema(value);
    } else if (key === "anyOf" && Array.isArray(value)) {
      out.anyOf = value.map((s: unknown) => (isSchema(s) ? toClaudeSchema(s) : s));
    } else {
      out[key] = Array.isArray(value) ? [...value] : value;
    }
  }
  if (out.type === "object") out.additionalProperties = false;
  return nullable === true ? { anyOf: [out, { type: "null" }] } : out;
}

/** One shared client, created on first use. The SDK retries 408/409/429/5xx
 * and connection errors with backoff (honoring retry-after). No client
 * timeout: the SDK's per-attempt default (10 min) sits far above
 * CALL_TIMEOUT_MS, so the per-call signal is what bounds a request. */
let sharedClient: Anthropic | undefined;
function client(): Anthropic {
  sharedClient ??= new Anthropic({ maxRetries: 3 });
  return sharedClient;
}

/** The HTTP status and the API's error type stay in the text:
 * providerFailure reads them back. */
function describeError(e: unknown, timeoutMs: number): string {
  // Checked first: APIUserAbortError is an APIError subclass. Only our
  // deadline signal aborts these calls.
  if (e instanceof Anthropic.APIUserAbortError) {
    return `Claude request timed out after ${Math.round(timeoutMs / 1000)}s`;
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return `Claude network error: ${e.message}`;
  }
  if (e instanceof Anthropic.APIError) {
    const type: unknown = e.type ?? (e.error as { error?: { type?: unknown } } | undefined)?.error?.type;
    const tag = typeof type === "string" && /^[a-z_]+$/.test(type) ? ` ${type}` : "";
    return `Claude HTTP ${e.status ?? "?"}${tag}: ${e.message.slice(0, 300)}`;
  }
  return `Claude request failed: ${e instanceof Error ? e.message : String(e)}`;
}

export type ProviderFailure =
  | "provider_credit"
  | "provider_auth"
  | "provider_config"
  | "provider_rate"
  | "provider_down";

const BY_TYPE = new Map<string, ProviderFailure>([
  ["billing_error", "provider_credit"],
  ["authentication_error", "provider_auth"],
  ["permission_error", "provider_auth"],
  ["not_found_error", "provider_config"],
  ["rate_limit_error", "provider_rate"],
  ["overloaded_error", "provider_down"],
  ["api_error", "provider_down"],
]);

// Running out of credit has come back as a 400 invalid_request_error with
// only the message to go on, and so does the spend limit set in the console
// ("API usage limits").
const CREDIT_TEXT = /credit|billing|insufficient|quota|usage limit/i;
const AUTH_TEXT = /invalid.{0,20}api.?key|authentication|permission/i;

/** What a failed call's error text (from describeError) says about the
 * provider: out of credit, a key it does not accept or permit, a model it
 * does not know (CLAUDE_MODEL), rate limited, or down. Null for anything
 * else, such as a request it rejected. */
export function providerFailure(error: string): ProviderFailure | null {
  if (/^Claude (network error|request timed out)/.test(error)) return "provider_down";
  const m = /^Claude HTTP (\d+|\?)(?: ([a-z_]+))?: ([\s\S]*)$/.exec(error);
  if (!m) return null;
  const byType = m[2] ? BY_TYPE.get(m[2]) : undefined;
  if (byType) return byType;
  const status = Number(m[1]);
  if (status >= 500) return "provider_down";
  if (status === 429) return "provider_rate";
  if (status === 402) return "provider_credit";
  if (status === 401 || status === 403) return "provider_auth";
  if (status === 404) return "provider_config";
  if (status === 400 && CREDIT_TEXT.test(m[3])) return "provider_credit";
  if (status === 400 && AUTH_TEXT.test(m[3])) return "provider_auth";
  return null;
}

const ALERT_EVERY_MS = 10 * 60_000;
const lastAlert = new Map<ProviderFailure, number>();

/** Logs a provider failure for the server's watcher (deploy/aws-lightsail/
 * watch.sh): credit, key and model problems as an `[alert:...]` error line,
 * at most one per kind every 10 minutes, the rest as one `[signal:...]` line
 * each. */
function reportFailure(error: string): string {
  const kind = providerFailure(error);
  if (kind === "provider_rate" || kind === "provider_down") {
    signal(kind, error);
  } else if (kind) {
    const now = Date.now();
    if (now - (lastAlert.get(kind) ?? -Infinity) >= ALERT_EVERY_MS) {
      lastAlert.set(kind, now);
      console.error(`[alert:${kind}] ${error}`);
      alertSentry("alert", kind, error);
    }
  }
  return error;
}

/** The user turn: the plain text, or the images followed by the text. */
function userContent(call: ClaudeJsonCall): string | Anthropic.ContentBlockParam[] {
  if (!call.images?.length) return call.user;
  return [
    ...call.images.map(
      (image): Anthropic.ImageBlockParam => ({
        type: "image",
        source: { type: "base64", media_type: image.mediaType, data: image.data },
      }),
    ),
    { type: "text", text: call.user },
  ];
}

export async function claudeJson<T>(
  call: ClaudeJsonCall,
): Promise<ClaudeJsonResult<T>> {
  if (!hasApiKey()) return { ok: false, blocked: false, error: "ANTHROPIC_API_KEY not set" };

  const timeoutMs = call.timeoutMs ?? CALL_TIMEOUT_MS;
  let message: Anthropic.Message;
  try {
    message = await client().messages.create(
      {
        model: call.model ?? JUDGE_MODEL,
        max_tokens: MAX_TOKENS,
        system: systemParam(call.system, call.systemTail, call.cache !== false),
        messages: [{ role: "user", content: userContent(call) }],
        output_config: {
          format: { type: "json_schema", schema: toClaudeSchema(call.schema) },
          effort: call.effort ?? defaultEffort(),
        },
      },
      { signal: AbortSignal.timeout(timeoutMs) },
    );
  } catch (e) {
    return { ok: false, blocked: false, error: reportFailure(describeError(e, timeoutMs)) };
  }

  const u = message.usage;
  const cache = cacheCounts(u);
  console.log(
    `[claude] tokens in=${u.input_tokens} out=${u.output_tokens} total=${u.input_tokens + u.output_tokens + cache.cacheRead + cache.cacheWrite} cache_read=${cache.cacheRead} cache_write=${cache.cacheWrite}`,
  );
  meter(call.model ?? JUDGE_MODEL, { input: u.input_tokens, output: u.output_tokens, searches: 0, ...cache });

  // Branch on stop_reason before reading content: a refusal may not match
  // the schema, and a max_tokens stop leaves the JSON truncated.
  if (message.stop_reason === "refusal") {
    return { ok: false, blocked: true, reason: message.stop_details?.category ?? "refusal" };
  }
  if (message.stop_reason === "max_tokens") {
    return { ok: false, blocked: false, error: "response hit max_tokens (truncated JSON)" };
  }

  // Thinking blocks may precede the answer — select text blocks by type.
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!text) {
    return { ok: false, blocked: false, error: `empty response (stop_reason: ${message.stop_reason ?? "?"})` };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, blocked: false, error: "response was not valid JSON" };
  }
}

/** The basic web search tool (no dynamic filtering): every result comes back
 * as a web_search_tool_result block, where cited sources are verified. */
export const WEB_SEARCH_TOOL = "web_search_20250305";

export type ClaudeSearchJsonCall = ClaudeJsonCall & {
  /** The web search tool's max_uses for this request. */
  maxSearches: number;
};

export type ClaudeSearchJsonResult<T> =
  | {
      ok: true;
      data: T;
      /** Web searches the request ran (usage.server_tool_use). */
      searches: number;
      /** url -> title of every result the searches returned. */
      results: Map<string, string>;
    }
  | { ok: false; blocked: true; reason: string }
  | { ok: false; blocked: false; error: string };

/**
 * One structured-JSON call with Anthropic's server-side web search tool
 * available. The search runs inside the request (no client tool loop), and
 * the answer still follows the JSON schema. Structured output suppresses
 * text citations, so the result also carries every URL the searches
 * returned: callers check cited URLs against it. A `pause_turn` stop (the
 * server loop hit its iteration limit) is an error, never resumed.
 */
export async function claudeSearchJson<T>(
  call: ClaudeSearchJsonCall,
): Promise<ClaudeSearchJsonResult<T>> {
  if (!hasApiKey()) return { ok: false, blocked: false, error: "ANTHROPIC_API_KEY not set" };

  const timeoutMs = call.timeoutMs ?? CALL_TIMEOUT_MS;
  const model = call.model ?? JUDGE_MODEL;
  let message: Anthropic.Message;
  try {
    message = await client().messages.create(
      {
        model,
        max_tokens: MAX_TOKENS,
        system: systemParam(call.system, call.systemTail, call.cache !== false),
        messages: [{ role: "user", content: call.user }],
        tools: [{ type: WEB_SEARCH_TOOL, name: "web_search", max_uses: call.maxSearches }],
        output_config: {
          format: { type: "json_schema", schema: toClaudeSchema(call.schema) },
          effort: call.effort ?? defaultEffort(),
        },
      },
      { signal: AbortSignal.timeout(timeoutMs) },
    );
  } catch (e) {
    return { ok: false, blocked: false, error: reportFailure(describeError(e, timeoutMs)) };
  }

  const results = new Map<string, string>();
  let searchCalls = 0;
  for (const block of message.content) {
    if (block.type === "server_tool_use" && block.name === "web_search") searchCalls += 1;
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) if (!results.has(r.url)) results.set(r.url, r.title);
    }
  }
  // Billing counts come from usage; the blocks are the backstop if usage
  // under-reports, so a search that returned results is never read as none.
  const u = message.usage;
  const searches = Math.max(u.server_tool_use?.web_search_requests ?? 0, searchCalls);
  const cache = cacheCounts(u);
  console.log(
    `[claude] tokens in=${u.input_tokens} out=${u.output_tokens} total=${u.input_tokens + u.output_tokens + cache.cacheRead + cache.cacheWrite} cache_read=${cache.cacheRead} cache_write=${cache.cacheWrite} searches=${searches} results=${results.size}`,
  );
  meter(model, { input: u.input_tokens, output: u.output_tokens, searches, ...cache });

  if (message.stop_reason === "refusal") {
    return { ok: false, blocked: true, reason: message.stop_details?.category ?? "refusal" };
  }
  if (message.stop_reason === "max_tokens") {
    return { ok: false, blocked: false, error: "response hit max_tokens (truncated JSON)" };
  }
  if (message.stop_reason === "pause_turn") {
    return { ok: false, blocked: false, error: "search loop paused (pause_turn)" };
  }

  // The answer is the last text block: with tools, short text may come
  // before the searches, and thinking blocks may lead.
  const texts = message.content.filter((b): b is Anthropic.TextBlock => b.type === "text");
  const text = texts.length ? texts[texts.length - 1].text : "";
  if (!text) {
    return { ok: false, blocked: false, error: `empty response (stop_reason: ${message.stop_reason ?? "?"})` };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T, searches, results };
  } catch {
    return { ok: false, blocked: false, error: "response was not valid JSON" };
  }
}
