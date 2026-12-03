import { runInBackground } from "@/lib/background";
import { ntfySender } from "@/lib/ntfy";

/** Pings the owner's phone for an intimate-image report. Fixed text only: no
 * report content, names, ids or links leave the server. Skipped without NTFY_TOPIC. */
export function alertUrgentReport(): void {
  const send = ntfySender();
  if (!send) return;
  runInBackground("reports", () => send("Urgent report", "Urgent report waiting in support@okjudge.com", "high"));
}
