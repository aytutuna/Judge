/**
 * On Workers there is no log watcher (deploy/aws-lightsail/watch.sh), so the
 * lines it counted, `[alert:...]` and `[signal:...]`, also go to Sentry, where
 * alert rules email them. Alerts also go to the owner's phone through ntfy.
 * Nothing happens on Node. At most one Sentry event per kind and name a minute
 * per isolate, so a flood of rate-limit signals is one event, and one ntfy
 * message per alert name every 15 minutes.
 */

import { ntfySender } from "./ntfy";
import { keepAlive, workerEnv } from "./worker-env";

const EVERY_MS = 60_000;
const NTFY_EVERY_MS = 15 * 60_000;
const last = new Map<string, number>();
const lastNtfy = new Map<string, number>();
let sentry: Promise<typeof import("@sentry/cloudflare")> | undefined;

/** Details are provider and job error texts; keep emails and token-like strings off the phone. */
function phoneText(detail: string): string {
  return detail
    .replace(/\S+@\S+/g, "[email]")
    .replace(/\b(?:sk|glsa|xox\w)[-_]\S+|Bearer\s+\S+/gi, "[...]")
    .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, "[...]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function alertNtfy(name: string, detail: string | undefined, now: number): void {
  const send = ntfySender();
  if (!send || now - (lastNtfy.get(name) ?? -Infinity) < NTFY_EVERY_MS) return;
  lastNtfy.set(name, now);
  keepAlive(
    send(`Judge alert: ${name}`, detail ? phoneText(detail) : name, "high").catch((e) => {
      lastNtfy.delete(name);
      console.error("[alert] ntfy send failed:", e instanceof Error ? e.message : String(e));
    }),
  );
}

export function alertSentry(kind: "alert" | "signal", name: string, detail?: string, now: number = Date.now()): void {
  if (!workerEnv()) return;
  if (kind === "alert") alertNtfy(name, detail, now);
  if (!process.env.SENTRY_DSN) return;
  const key = `${kind}:${name}`;
  if (now - (last.get(key) ?? -Infinity) < EVERY_MS) return;
  last.set(key, now);
  void (sentry ??= import("@sentry/cloudflare"))
    .then((Sentry) =>
      Sentry.captureMessage(`[${key}]${detail ? ` ${detail}` : ""}`, { level: kind === "alert" ? "error" : "warning", fingerprint: [key] }),
    )
    .catch(() => undefined);
}

/** For tests. */
export function forgetAlerts(): void {
  last.clear();
  lastNtfy.clear();
}
