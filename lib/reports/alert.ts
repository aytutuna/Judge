import { runInBackground } from "@/lib/background";

/** Pings the owner's phone for an intimate-image report. Fixed text only: no
 * report content, names, ids or links leave the server. Skipped without NTFY_TOPIC. */
export function alertUrgentReport(): void {
  const topic = process.env.NTFY_TOPIC?.trim();
  if (!topic) return;
  runInBackground("reports", async () => {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers: { Priority: "high", Title: "Urgent report" },
      body: "Urgent report waiting in support@okjudge.com",
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
  });
}
