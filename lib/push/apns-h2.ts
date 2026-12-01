import http2, { type ClientHttp2Session } from "node:http2";
import { TimedOut, type ApnsRequest, type ApnsResponse, type ApnsTransport } from "./apns";

const IDLE_MS = 5 * 60_000;
const PING_MS = 2000;

const RETRY_ON_NEW_SESSION = new Set(["ERR_HTTP2_GOAWAY_SESSION", "ERR_HTTP2_INVALID_SESSION", "ERR_HTTP2_STREAM_CANCEL", "ERR_HTTP2_STREAM_ERROR", "ECONNRESET", "EPIPE", "ERR_HTTP2_ERROR"]);

/**
 * A long-lived HTTP/2 session per host. A session that says goaway or goes
 * idle is closed gracefully, so requests already taken keep their answer, and
 * one that errors is destroyed; the next send reconnects. A timeout cancels
 * only its own stream and pings the session, which is destroyed if the ping
 * goes unanswered. A request that dies with its session before any answer
 * is repeated once on a fresh one. Sessions are
 * unref'd (an idle connection never keeps the process alive) and close after
 * five idle minutes. `connect` is only swapped by tests.
 */
export function createH2Transport(connect: (host: string) => ClientHttp2Session = (host) => http2.connect(`https://${host}`)): ApnsTransport & { close(): void } {
  const sessions = new Map<string, ClientHttp2Session>();

  const drop = (host: string, s: ClientHttp2Session, graceful = false) => {
    if (sessions.get(host) === s) sessions.delete(host);
    if (s.destroyed) return;
    if (graceful) s.close();
    else s.destroy();
  };

  const sessionFor = (host: string): ClientHttp2Session => {
    const have = sessions.get(host);
    if (have && !have.closed && !have.destroyed) return have;
    const s = connect(host);
    sessions.set(host, s);
    s.unref();
    s.setTimeout(IDLE_MS, () => drop(host, s, true));
    s.on("goaway", () => drop(host, s, true));
    s.on("close", () => drop(host, s));
    s.on("error", () => drop(host, s));
    return s;
  };

  // A timeout may mean the connection is dead, not just the stream. Ping the
  // session; no ack in time and it is destroyed. Later sends wait for the verdict.
  const probes = new Map<ClientHttp2Session, Promise<void>>();
  const probe = (host: string, s: ClientHttp2Session) => {
    if (probes.has(s) || s.closed || s.destroyed) return;
    const p = new Promise<void>((done) => {
      const timer = setTimeout(() => {
        drop(host, s);
        done();
      }, PING_MS);
      try {
        s.ping((err) => {
          clearTimeout(timer);
          if (err) drop(host, s);
          done();
        });
      } catch {
        clearTimeout(timer);
        drop(host, s);
        done();
      }
    }).finally(() => probes.delete(s));
    probes.set(s, p);
  };

  const once = async (r: ApnsRequest): Promise<ApnsResponse> => {
    let session = sessionFor(r.host);
    while (probes.has(session)) {
      await probes.get(session);
      session = sessionFor(r.host);
    }
    return new Promise((resolve, reject) => {
      if (r.signal?.aborted) return reject(new TimedOut("aborted"));
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        r.signal?.removeEventListener("abort", onAbort);
        fn();
      };
      let req: ReturnType<ClientHttp2Session["request"]>;
      try {
        req = session.request({ ":method": "POST", ":path": r.path, ...r.headers });
      } catch (e) {
        drop(r.host, session);
        return reject(e);
      }
      const cancel = (why: Error) => {
        finish(() => reject(why));
        req.close(http2.constants.NGHTTP2_CANCEL);
      };
      const timer = setTimeout(() => {
        cancel(new TimedOut("timeout"));
        probe(r.host, session);
      }, r.timeoutMs);
      const onAbort = () => cancel(new TimedOut("aborted"));
      r.signal?.addEventListener("abort", onAbort, { once: true });
      let status = 0;
      let apnsId: string | undefined;
      const chunks: Buffer[] = [];
      req.on("response", (h) => {
        status = Number(h[":status"]);
        const id = h["apns-id"];
        apnsId = Array.isArray(id) ? id[0] : id;
      });
      req.on("data", (c: Buffer) => chunks.push(c));
      const complete = () =>
        finish(() => {
          if (status === 0) {
            if (session.closed || session.destroyed) drop(r.host, session);
            reject(Object.assign(new Error("session closed"), { code: "ERR_HTTP2_GOAWAY_SESSION" }));
          } else resolve({ status, apnsId, body: Buffer.concat(chunks).toString("utf8") });
        });
      req.on("end", complete);
      req.on("close", complete);
      req.on("error", (e) => finish(() => reject(e)));
      req.end(r.body);
    });
  };

  return {
    async request(r) {
      try {
        return await once(r);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (e instanceof TimedOut || !code || !RETRY_ON_NEW_SESSION.has(code)) throw e;
        return once(r);
      }
    },
    close() {
      for (const s of sessions.values()) s.destroy();
      sessions.clear();
    },
  };
}
