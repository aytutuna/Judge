import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerEnv } from "../cloudflare/env";
import { setWorkerEnv } from "../lib/worker-env";

const captured: { message: string; context: unknown }[] = [];
vi.mock("@sentry/cloudflare", () => ({
  captureMessage: (message: string, context: unknown) => void captured.push({ message, context }),
}));
const { alertSentry, forgetAlerts } = await import("../lib/alert");
const { signal } = await import("../lib/signals");

const flush = () => new Promise((r) => setTimeout(r, 100));

beforeEach(() => {
  captured.length = 0;
  forgetAlerts();
  process.env.SENTRY_DSN = "https://key@example.test/1";
});
afterEach(() => {
  setWorkerEnv(undefined as unknown as WorkerEnv);
  delete process.env.SENTRY_DSN;
});

describe("alertSentry", () => {
  it("sends nothing on Node", async () => {
    signal("webhook_bad_secret");
    await flush();
    expect(captured).toEqual([]);
  });

  it("sends a signal and an alert on Workers, grouped by kind and name", async () => {
    setWorkerEnv({} as WorkerEnv);
    signal("webhook_bad_secret", "bucket=x");
    alertSentry("alert", "backup", "no copy");
    await flush();
    expect(captured.map((c) => c.message)).toEqual(["[signal:webhook_bad_secret] bucket=x", "[alert:backup] no copy"]);
    expect(captured[1].context).toMatchObject({ level: "error", fingerprint: ["alert:backup"] });
  });

  it("sends one event a minute for a flood of the same signal", async () => {
    setWorkerEnv({} as WorkerEnv);
    for (let i = 0; i < 20; i++) alertSentry("signal", "rate_limited", undefined, 1_000 + i);
    alertSentry("signal", "rate_limited", undefined, 62_000);
    await flush();
    expect(captured).toHaveLength(2);
  });

  it("sends nothing without a DSN", async () => {
    setWorkerEnv({} as WorkerEnv);
    delete process.env.SENTRY_DSN;
    alertSentry("alert", "backup");
    await flush();
    expect(captured).toEqual([]);
  });
});

describe("alert to ntfy", () => {
  const posts: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    posts.length = 0;
    process.env.NTFY_TOPIC = "judge-test";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      posts.push({ url, init });
      return new Response("ok");
    });
    setWorkerEnv({} as WorkerEnv);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.NTFY_TOPIC;
    delete process.env.NTFY_URL;
    delete process.env.NTFY_TOKEN;
  });

  it("posts an alert with a high priority", async () => {
    process.env.NTFY_TOKEN = "tok";
    alertSentry("alert", "provider_credit", "Claude HTTP 402: credit balance is too low");
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe("https://ntfy.sh/judge-test");
    expect(posts[0].init.headers).toMatchObject({ Priority: "high", Title: "Judge alert: provider_credit", Authorization: "Bearer tok" });
    expect(posts[0].init.body).toBe("Claude HTTP 402: credit balance is too low");
  });

  it("does not forward signals", async () => {
    alertSentry("signal", "rate_limited", "bucket=x");
    await flush();
    expect(posts).toEqual([]);
  });

  it("sends one message per alert name every 15 minutes", async () => {
    alertSentry("alert", "backup", "a", 1_000);
    alertSentry("alert", "backup", "b", 800_000);
    alertSentry("alert", "push", "c", 800_000);
    alertSentry("alert", "backup", "d", 1_000 + 15 * 60_000);
    await flush();
    expect(posts.map((p) => (p.init.headers as Record<string, string>).Title)).toEqual([
      "Judge alert: backup",
      "Judge alert: push",
      "Judge alert: backup",
    ]);
  });

  it("sends nothing without NTFY_TOPIC", async () => {
    delete process.env.NTFY_TOPIC;
    alertSentry("alert", "backup", "x");
    await flush();
    expect(posts).toEqual([]);
  });

  it("sends nothing on Node", async () => {
    setWorkerEnv(undefined as unknown as WorkerEnv);
    alertSentry("alert", "backup", "x");
    await flush();
    expect(posts).toEqual([]);
  });

  it("trims the detail and hides emails and long tokens", async () => {
    alertSentry("alert", "report_email", `bounced for a@b.com key ${"k1".repeat(20)} sk-ant-abc Bearer xyz ${"x ".repeat(200)}`);
    await flush();
    const body = String(posts[0].init.body);
    expect(body).toMatch(/^bounced for \[email\] key \[\.\.\.\] \[\.\.\.\] \[\.\.\.\] x x/);
    expect(body.length).toBeLessThanOrEqual(200);
  });

  it("keeps model names and push reasons readable", async () => {
    alertSentry("alert", "provider_config", 'Claude HTTP 404 not_found_error: model claude-old-5-1 TooManyProviderTokenUpdates');
    await flush();
    expect(String(posts[0].init.body)).toContain("claude-old-5-1 TooManyProviderTokenUpdates");
  });

  it("tries again at once after a failed post", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 503 }));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    alertSentry("alert", "backup", "x", 1_000);
    await flush();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      posts.push({ url, init });
      return new Response("ok");
    });
    alertSentry("alert", "backup", "y", 2_000);
    await flush();
    expect(posts).toHaveLength(1);
    err.mockRestore();
  });

  it("ntfy still works when Sentry has no DSN, and a failed post is swallowed", async () => {
    delete process.env.SENTRY_DSN;
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    alertSentry("alert", "backup", "x");
    await flush();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
