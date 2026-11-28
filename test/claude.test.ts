import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());

// Keep the real SDK (error classes, types) but swap the network call.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class MockAnthropic extends actual.default {
    constructor() {
      super({ apiKey: "test-key" });
      this.messages = { create } as unknown as typeof this.messages;
    }
  }
  return { ...actual, default: MockAnthropic };
});

import Anthropic from "@anthropic-ai/sdk";
import {
  CHILD_SAFETY_PROMPT,
  childSafetyOn,
  claudeJson,
  claudeSearchJson,
  providerFailure,
  toClaudeSchema,
  withChildSafety,
  withUsageMeter,
} from "../lib/claude";
import { JUDGE_SCHEMA } from "../lib/judge";

type Schema = Record<string, unknown>;

/** Every subschema in the tree, depth-first. */
function walk(schema: unknown, out: Schema[] = []): Schema[] {
  if (Array.isArray(schema)) {
    for (const s of schema) walk(s, out);
  } else if (typeof schema === "object" && schema !== null) {
    const s = schema as Schema;
    out.push(s);
    if (s.properties) for (const p of Object.values(s.properties as Schema)) walk(p, out);
    if (s.items) walk(s.items, out);
    if (s.anyOf) walk(s.anyOf, out);
  }
  return out;
}

function message(overrides: Record<string, unknown> = {}): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text: '{"answer":"yes"}', citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 12, output_tokens: 34 },
    ...overrides,
  } as unknown as Anthropic.Message;
}

const CALL = {
  system: "sys",
  user: "usr",
  schema: {
    type: "object",
    properties: { answer: { type: "string" } },
    required: ["answer"],
  },
};

beforeEach(() => {
  create.mockReset();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("JUDGE_EFFORT", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toClaudeSchema", () => {
  const converted = toClaudeSchema(JUDGE_SCHEMA as unknown as Schema);

  it("adds additionalProperties: false to every object", () => {
    const objects = walk(converted).filter((s) => s.type === "object");
    // root, split_points item, conditional item, argument_map, 2x CLAIM
    expect(objects.length).toBe(6);
    for (const o of objects) expect(o.additionalProperties).toBe(false);
  });

  it("turns nullable into anyOf with null and leaves no nullable keys", () => {
    const props = converted.properties as Record<string, Schema>;
    for (const key of ["split_points", "conditional"]) {
      const anyOf = props[key].anyOf as Schema[];
      expect(anyOf).toHaveLength(2);
      expect(anyOf[0].type).toBe("array");
      expect(anyOf[1]).toEqual({ type: "null" });
    }
    expect(walk(converted).some((s) => "nullable" in s)).toBe(false);
  });

  it("preserves property order, keeping leaning/leaning_reason last", () => {
    const keys = Object.keys(converted.properties as Schema);
    expect(keys).toEqual(Object.keys(JUDGE_SCHEMA.properties));
    expect(keys.slice(-2)).toEqual(["leaning", "leaning_reason"]);
    expect((converted.required as string[]).slice(-2)).toEqual(["leaning", "leaning_reason"]);
  });

  it("keeps enums and does not mutate its input", () => {
    const before = JSON.stringify(JUDGE_SCHEMA);
    const again = toClaudeSchema(JUDGE_SCHEMA as unknown as Schema);
    expect((again.properties as Record<string, Schema>).verdict.enum).toEqual(
      JUDGE_SCHEMA.properties.verdict.enum,
    );
    expect(JSON.stringify(JUDGE_SCHEMA)).toBe(before);
  });
});

describe("claudeJson (mocked SDK)", () => {
  it("returns parsed data and sends a structured-output request", async () => {
    create.mockResolvedValueOnce(message());
    const res = await claudeJson<{ answer: string }>(CALL);
    expect(res).toEqual({ ok: true, data: { answer: "yes" } });

    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      system: "sys",
      messages: [{ role: "user", content: "usr" }],
      output_config: {
        format: { type: "json_schema", schema: toClaudeSchema(CALL.schema) },
        effort: "medium",
      },
    });
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("thinking");
  });

  it("reads the text block after leading thinking blocks", async () => {
    create.mockResolvedValueOnce(
      message({
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: '{"answer":"no"}', citations: null },
        ],
      }),
    );
    expect(await claudeJson(CALL)).toEqual({ ok: true, data: { answer: "no" } });
  });

  it("maps a refusal to blocked with the category", async () => {
    create.mockResolvedValueOnce(
      message({
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "general_harms", explanation: null },
      }),
    );
    expect(await claudeJson(CALL)).toEqual({ ok: false, blocked: true, reason: "general_harms" });
  });

  it("falls back to 'refusal' when no category is given", async () => {
    create.mockResolvedValueOnce(message({ stop_reason: "refusal", stop_details: null }));
    expect(await claudeJson(CALL)).toEqual({ ok: false, blocked: true, reason: "refusal" });
  });

  it("treats a max_tokens stop as an error", async () => {
    create.mockResolvedValueOnce(message({ stop_reason: "max_tokens" }));
    const res = await claudeJson(CALL);
    expect(res.ok).toBe(false);
    expect(res).toMatchObject({ blocked: false });
  });

  it("treats invalid JSON as an error", async () => {
    create.mockResolvedValueOnce(
      message({ content: [{ type: "text", text: '{"answer":', citations: null }] }),
    );
    expect(await claudeJson(CALL)).toEqual({
      ok: false,
      blocked: false,
      error: "response was not valid JSON",
    });
  });

  it("treats a missing text block as an error", async () => {
    create.mockResolvedValueOnce(message({ content: [] }));
    const res = await claudeJson(CALL);
    expect(res).toMatchObject({ ok: false, blocked: false });
  });

  it("keeps the HTTP status in API error text (route quota detection)", async () => {
    create.mockRejectedValueOnce(
      new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers()),
    );
    const res = await claudeJson(CALL);
    expect(res.ok).toBe(false);
    const error = !res.ok && !res.blocked ? res.error : "";
    expect(error).toMatch(/^Claude HTTP 429: /);
    expect(/\bHTTP 429\b/.test(error)).toBe(true);
  });

  it("maps connection errors to a network error", async () => {
    create.mockRejectedValueOnce(new Anthropic.APIConnectionError({ message: "socket hang up" }));
    const res = await claudeJson(CALL);
    expect(res).toMatchObject({ ok: false, blocked: false });
    expect(!res.ok && !res.blocked ? res.error : "").toMatch(/^Claude network error/);
  });

  it("bounds every call with an abort signal (default and per-call budget)", async () => {
    create.mockResolvedValue(message());
    await claudeJson(CALL);
    await claudeJson({ ...CALL, timeoutMs: 5_000 });
    for (const c of create.mock.calls) {
      expect(c[1]?.signal).toBeInstanceOf(AbortSignal);
      expect(c[1]?.signal.aborted).toBe(false);
    }
  });

  it("maps a deadline abort to a timeout error, not an HTTP error", async () => {
    create.mockRejectedValueOnce(new Anthropic.APIUserAbortError());
    const res = await claudeJson({ ...CALL, timeoutMs: 5_000 });
    expect(res).toEqual({
      ok: false,
      blocked: false,
      error: "Claude request timed out after 5s",
    });
  });

  it("does not call the API without a key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await claudeJson(CALL)).toEqual({
      ok: false,
      blocked: false,
      error: "ANTHROPIC_API_KEY not set",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("uses an explicit effort, else JUDGE_EFFORT, else medium", async () => {
    create.mockResolvedValue(message());
    await claudeJson({ ...CALL, effort: "low" });
    vi.stubEnv("JUDGE_EFFORT", "high");
    await claudeJson(CALL);
    vi.stubEnv("JUDGE_EFFORT", "bogus");
    await claudeJson(CALL);
    const efforts = create.mock.calls.map((c) => c[0].output_config.effort);
    expect(efforts).toEqual(["low", "high", "medium"]);
  });
});

describe("claudeSearchJson (mocked SDK)", () => {
  const SEARCH_CALL = { ...CALL, model: "claude-haiku-5-5", effort: "low" as const, maxSearches: 3 };

  function searched(overrides: Record<string, unknown> = {}): Anthropic.Message {
    return message({
      content: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" }, caller: { type: "direct" } },
        {
          type: "web_search_tool_result",
          tool_use_id: "s1",
          caller: { type: "direct" },
          content: [
            { type: "web_search_result", url: "https://a.org/x", title: "A", encrypted_content: "e", page_age: null },
            { type: "web_search_result", url: "https://b.org/y", title: "B", encrypted_content: "e", page_age: null },
          ],
        },
        {
          type: "web_search_tool_result",
          tool_use_id: "s2",
          caller: { type: "direct" },
          content: { type: "web_search_tool_result_error", error_code: "unavailable" },
        },
        { type: "text", text: "Let me check.", citations: null },
        { type: "text", text: '{"answer":"yes"}', citations: null },
      ],
      usage: { input_tokens: 2000, output_tokens: 300, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
      ...overrides,
    });
  }

  it("sends the web search tool with max_uses next to the JSON-schema output", async () => {
    create.mockResolvedValueOnce(searched());
    const res = await claudeSearchJson<{ answer: string }>(SEARCH_CALL);
    expect(res.ok).toBe(true);
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      system: "sys",
      messages: [{ role: "user", content: "usr" }],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
      output_config: { format: { type: "json_schema", schema: toClaudeSchema(CALL.schema) }, effort: "low" },
    });
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("tool_choice");
    expect(create.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("parses the last text block and returns the search count and result URLs", async () => {
    create.mockResolvedValueOnce(searched());
    const res = await claudeSearchJson<{ answer: string }>(SEARCH_CALL);
    expect(res).toEqual({
      ok: true,
      data: { answer: "yes" },
      searches: 2,
      results: new Map([
        ["https://a.org/x", "A"],
        ["https://b.org/y", "B"],
      ]),
    });
  });

  it("counts the search calls in the content when usage under-reports them", async () => {
    create.mockResolvedValueOnce(
      searched({ usage: { input_tokens: 2000, output_tokens: 300, server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 } } }),
    );
    expect(await claudeSearchJson(SEARCH_CALL)).toMatchObject({ ok: true, searches: 1 });
  });

  it("counts zero searches when the model did not search", async () => {
    create.mockResolvedValueOnce(message({ usage: { input_tokens: 10, output_tokens: 5, server_tool_use: null } }));
    const res = await claudeSearchJson(SEARCH_CALL);
    expect(res).toMatchObject({ ok: true, searches: 0 });
  });

  it("treats pause_turn and max_tokens as errors and a refusal as blocked", async () => {
    create.mockResolvedValueOnce(searched({ stop_reason: "pause_turn" }));
    expect(await claudeSearchJson(SEARCH_CALL)).toEqual({
      ok: false,
      blocked: false,
      error: "search loop paused (pause_turn)",
    });
    create.mockResolvedValueOnce(searched({ stop_reason: "max_tokens" }));
    expect(await claudeSearchJson(SEARCH_CALL)).toMatchObject({ ok: false, blocked: false });
    create.mockResolvedValueOnce(
      searched({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } }),
    );
    expect(await claudeSearchJson(SEARCH_CALL)).toEqual({ ok: false, blocked: true, reason: "cyber" });
  });

  it("maps HTTP errors and timeouts like claudeJson", async () => {
    create.mockRejectedValueOnce(new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers()));
    const res = await claudeSearchJson(SEARCH_CALL);
    expect(!res.ok && !res.blocked ? res.error : "").toMatch(/^Claude HTTP 429: /);
    create.mockRejectedValueOnce(new Anthropic.APIUserAbortError());
    expect(await claudeSearchJson({ ...SEARCH_CALL, timeoutMs: 40_000 })).toEqual({
      ok: false,
      blocked: false,
      error: "Claude request timed out after 40s",
    });
  });

  it("does not call the API without a key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await claudeSearchJson(SEARCH_CALL)).toMatchObject({ ok: false, blocked: false });
    expect(create).not.toHaveBeenCalled();
  });
});

describe("withUsageMeter", () => {
  it("totals tokens and searches per model across parallel calls inside the meter only", async () => {
    create.mockImplementation(async (params: { model: string; tools?: unknown[] }) =>
      params.tools
        ? message({ usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } } })
        : message({ usage: { input_tokens: 10, output_tokens: 20 } }),
    );
    const { value, usage } = await withUsageMeter(async () => {
      await Promise.all([
        claudeJson({ ...CALL, model: "claude-sonnet-5-5" }),
        claudeJson({ ...CALL, model: "claude-haiku-5-5" }),
        claudeSearchJson({ ...CALL, model: "claude-haiku-5-5", maxSearches: 3 }),
      ]);
      return "done";
    });
    // Outside any meter: not counted anywhere.
    await claudeJson(CALL);
    expect(value).toBe("done");
    expect(usage).toEqual({
      calls: 3,
      input: 1020,
      output: 140,
      searches: 2,
      cacheRead: 0,
      cacheWrite: 0,
      byModel: {
        "claude-sonnet-5-5": { calls: 1, input: 10, output: 20, searches: 0, cacheRead: 0, cacheWrite: 0 },
        "claude-haiku-5-5": { calls: 2, input: 1010, output: 120, searches: 2, cacheRead: 0, cacheWrite: 0 },
      },
    });
  });
});

describe("providerFailure", () => {
  it.each([
    ["Claude HTTP 402: billing_error", "provider_credit"],
    ["Claude HTTP 400: 400 Your credit balance is too low to access the API.", "provider_credit"],
    ["Claude HTTP 400: You have reached your specified API usage limits.", "provider_credit"],
    ["Claude HTTP 401: invalid x-api-key", "provider_auth"],
    ["Claude HTTP 403: permission_error", "provider_auth"],
    ["Claude HTTP 403 permission_error: 403 {}", "provider_auth"],
    ["Claude HTTP 401 authentication_error: 401 {}", "provider_auth"],
    ["Claude HTTP 400 billing_error: 400 {}", "provider_credit"],
    ["Claude HTTP 400 invalid_request_error: 400 Your credit balance is too low", "provider_credit"],
    ["Claude HTTP 400 invalid_request_error: max_tokens: too large", null],
    ["Claude HTTP 400: account balance", null],
    ["Claude HTTP 413 request_too_large: no credit for that", null],
    ["Claude HTTP 400 constructor: x", null],
    ["Claude HTTP 404 not_found_error: 404 {}", "provider_config"],
    ["Claude HTTP 404: model: claude-nope", "provider_config"],
    ["Claude HTTP 429 rate_limit_error: 429 {}", "provider_rate"],
    ["Claude HTTP 529 overloaded_error: 529 {}", "provider_down"],
    ["Claude HTTP 500 api_error: 500 {}", "provider_down"],
    ["Claude HTTP 429: rate limited", "provider_rate"],
    ["Claude HTTP 529: overloaded", "provider_down"],
    ["Claude HTTP 500: Internal server error", "provider_down"],
    ["Claude network error: socket hang up", "provider_down"],
    ["Claude request timed out after 120s", "provider_down"],
    ["Claude HTTP 400: max_tokens: too large", null],
    ["Claude request failed: boom", null],
    ["response was not valid JSON", null],
  ])("%s -> %s", (error, kind) => {
    expect(providerFailure(error)).toBe(kind);
  });
});

describe("provider failure log lines", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const credit = () => new Anthropic.APIError(402, undefined, "credit balance too low", new Headers());

  it("logs an alert line for running out of credit, at most once in 10 minutes", async () => {
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    create.mockRejectedValueOnce(credit());
    const res = await claudeJson(CALL);
    expect(res).toMatchObject({ ok: false, blocked: false });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toMatch(/^\[alert:provider_credit\] Claude HTTP 402: /);

    vi.setSystemTime(new Date("2030-01-01T00:09:00Z"));
    create.mockRejectedValueOnce(credit());
    await claudeSearchJson({ ...CALL, maxSearches: 1 });
    expect(console.error).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2030-01-01T00:10:00Z"));
    create.mockRejectedValueOnce(credit());
    await claudeJson(CALL);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("logs a rejected key as its own alert", async () => {
    vi.setSystemTime(new Date("2030-02-01T00:00:00Z"));
    create.mockRejectedValueOnce(new Anthropic.AuthenticationError(401, undefined, "invalid x-api-key", new Headers()));
    await claudeJson(CALL);
    expect(vi.mocked(console.error).mock.calls[0][0]).toMatch(/^\[alert:provider_auth\] Claude HTTP 401: /);
  });

  it("logs an unknown model as a config alert, at most once in 10 minutes", async () => {
    vi.setSystemTime(new Date("2030-03-01T00:00:00Z"));
    const notFound = () =>
      Anthropic.APIError.generate(
        404,
        { type: "error", error: { type: "not_found_error", message: "model: claude-nope" } },
        undefined,
        new Headers(),
      );
    create.mockRejectedValueOnce(notFound());
    const res = await claudeJson(CALL);
    expect(res).toMatchObject({ ok: false, blocked: false });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toMatch(
      /^\[alert:provider_config\] Claude HTTP 404 not_found_error: /,
    );

    vi.setSystemTime(new Date("2030-03-01T00:05:00Z"));
    create.mockRejectedValueOnce(notFound());
    await claudeSearchJson({ ...CALL, maxSearches: 1 });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("reads the error type from the response body before the status", async () => {
    vi.setSystemTime(new Date("2030-04-01T00:00:00Z"));
    create.mockRejectedValueOnce(
      Anthropic.APIError.generate(
        400,
        { type: "error", error: { type: "billing_error", message: "payment required" } },
        undefined,
        new Headers(),
      ),
    );
    await claudeJson(CALL);
    expect(vi.mocked(console.error).mock.calls[0][0]).toMatch(
      /^\[alert:provider_credit\] Claude HTTP 400 billing_error: /,
    );
  });

  it("logs a signal line for every rate limit and outage", async () => {
    create.mockRejectedValueOnce(new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers()));
    create.mockRejectedValueOnce(new Anthropic.APIConnectionError({ message: "socket hang up" }));
    create.mockRejectedValueOnce(new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers()));
    await claudeJson(CALL);
    await claudeJson(CALL);
    await claudeSearchJson({ ...CALL, maxSearches: 1 });
    const lines = vi.mocked(console.warn).mock.calls.map((c) => String(c[0]).split(" ")[0]);
    expect(lines).toEqual(["[signal:provider_rate]", "[signal:provider_down]", "[signal:provider_rate]"]);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("withChildSafety", () => {
  const systemOf = (n = 0) => (create.mock.calls[n][0] as { system: string }).system;

  it("adds the child-safety prompt to every call inside it, and to nothing outside", async () => {
    create.mockResolvedValue(message());
    await claudeJson(CALL);
    expect(systemOf(0)).toBe("sys");
    await withChildSafety(true, async () => {
      await Promise.all([claudeJson(CALL), claudeJson(CALL)]);
      await new Promise((r) => setTimeout(r, 1));
      await claudeJson(CALL);
    });
    for (const n of [1, 2, 3]) expect(systemOf(n)).toBe(`sys

${CHILD_SAFETY_PROMPT}`);
    await withChildSafety(false, () => claudeJson(CALL));
    expect(systemOf(4)).toBe("sys");
    expect(childSafetyOn()).toBe(false);
  });

  it("covers the web-search call too, and nests under a usage meter", async () => {
    create.mockResolvedValue(message());
    await withChildSafety(true, () => withUsageMeter(() => claudeSearchJson({ ...CALL, maxSearches: 1 })));
    expect(systemOf(0)).toContain(CHILD_SAFETY_PROMPT);
  });
});

describe("prompt caching", () => {
  const LONG = "Rule. ".repeat(500);
  const body = (i = 0) => create.mock.calls[i][0] as Record<string, unknown>;

  beforeEach(() => create.mockResolvedValue(message()));

  it("marks a long system prompt, and nothing else", async () => {
    await claudeJson({ ...CALL, system: LONG });
    const sent = body();
    expect(sent.system).toEqual([{ type: "text", text: LONG, cache_control: { type: "ephemeral" } }]);
    expect(JSON.stringify(sent).match(/cache_control/g)).toHaveLength(1);
  });

  it("cache: false sends the same blocks without the mark", async () => {
    await claudeJson({ ...CALL, system: LONG, systemTail: "T" });
    await claudeJson({ ...CALL, system: LONG, systemTail: "T", cache: false });
    const marked = body(0).system as Record<string, unknown>[];
    const plain = body(1).system as Record<string, unknown>[];
    expect(plain).toEqual([{ type: "text", text: LONG }, { type: "text", text: "T" }]);
    expect(JSON.stringify(plain)).not.toContain("cache_control");
    expect(marked.map((b) => b.text)).toEqual(plain.map((b) => b.text));
  });

  it("logs the whole prompt in total, cached parts included", async () => {
    const log = vi.mocked(console.log);
    log.mockClear();
    create.mockResolvedValueOnce(
      message({ usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 } }),
    );
    await claudeJson(CALL);
    expect(String(log.mock.calls[0][0])).toContain("total=2410 cache_read=2000 cache_write=300");
  });

  it("leaves a short prompt a plain string without a mark", async () => {
    await claudeJson(CALL);
    expect(body().system).toBe("sys");
    expect(JSON.stringify(body())).not.toContain("cache_control");
  });

  it("puts the tail and the child-safety note after the cached block", async () => {
    await withChildSafety(true, () => claudeJson({ ...CALL, system: LONG, systemTail: "SEAT NOTE" }));
    expect(body().system).toEqual([
      { type: "text", text: LONG, cache_control: { type: "ephemeral" } },
      { type: "text", text: `SEAT NOTE\n\n${CHILD_SAFETY_PROMPT}` },
    ]);
  });

  it("keeps the cached prefix identical across seats and across requests", async () => {
    await claudeJson({ ...CALL, system: LONG, user: "one" });
    await claudeJson({ ...CALL, system: LONG, user: "two", systemTail: "analyze B first" });
    await withChildSafety(true, () => claudeJson({ ...CALL, system: LONG, user: "three", systemTail: "other order" }));
    const first = (i: number) => JSON.stringify((body(i).system as unknown[])[0]);
    expect(first(1)).toBe(first(0));
    expect(first(2)).toBe(first(0));
  });

  it("caches the system prompt of a search call, ahead of nothing it varies", async () => {
    create.mockResolvedValue(message({ usage: { input_tokens: 5, output_tokens: 5, server_tool_use: null } }));
    await claudeSearchJson({ ...CALL, system: LONG, maxSearches: 2 });
    const sent = body();
    expect(sent.system).toEqual([{ type: "text", text: LONG, cache_control: { type: "ephemeral" } }]);
    expect(JSON.stringify(sent.tools)).not.toContain("cache_control");
    expect(JSON.stringify(sent.messages)).not.toContain("cache_control");
  });

  it("totals cache reads and writes per model", async () => {
    create.mockResolvedValueOnce(
      message({ usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 } }),
    );
    create.mockResolvedValueOnce(
      message({ usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 2000 } }),
    );
    const { usage } = await withUsageMeter(async () => {
      await claudeJson({ ...CALL, system: LONG, model: "claude-sonnet-5-5" });
      await claudeJson({ ...CALL, system: LONG, model: "claude-sonnet-5-5" });
    });
    expect(usage.cacheRead).toBe(2000);
    expect(usage.cacheWrite).toBe(2000);
    expect(usage.byModel["claude-sonnet-5-5"]).toMatchObject({ calls: 2, input: 200, cacheRead: 2000, cacheWrite: 2000 });
  });
});
