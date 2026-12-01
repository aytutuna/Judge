import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultApnsTransport, fetchTransport, TimedOut } from "../lib/push/apns";
import { setWorkerEnv } from "../lib/worker-env";

const request = { host: "api.sandbox.push.apple.com", path: "/3/device/abc", headers: { authorization: "bearer t" }, body: "{}", timeoutMs: 50 };

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("judge.workerEnv")];
});

describe("APNs over fetch (Workers)", () => {
  it("posts to the host and returns status, apns-id and body", async () => {
    const fetchMock = vi.fn(async () => new Response('{"reason":"BadDeviceToken"}', { status: 400, headers: { "apns-id": "id-1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchTransport.request(request);
    expect(res).toEqual({ status: 400, apnsId: "id-1", body: '{"reason":"BadDeviceToken"}' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.sandbox.push.apple.com/3/device/abc");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ authorization: "bearer t" });
    expect(init.body).toBe("{}");
  });

  it("rejects with TimedOut when Apple does not answer in time", async () => {
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason))));
    await expect(fetchTransport.request(request)).rejects.toBeInstanceOf(TimedOut);
  });

  it("rejects with TimedOut when the caller aborts", async () => {
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason))));
    const cut = new AbortController();
    const pending = fetchTransport.request({ ...request, timeoutMs: 5000, signal: cut.signal });
    cut.abort();
    await expect(pending).rejects.toBeInstanceOf(TimedOut);
  });

  it("passes a connection error through", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network lost");
    });
    await expect(fetchTransport.request(request)).rejects.toThrow("network lost");
  });

  it("is the default only on Workers", () => {
    expect(defaultApnsTransport()).not.toBe(fetchTransport);
    setWorkerEnv({} as never);
    expect(defaultApnsTransport()).toBe(fetchTransport);
  });
});
