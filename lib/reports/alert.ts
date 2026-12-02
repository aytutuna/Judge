import { runInBackground } from "@/lib/background";

/** Pings the owner's phone for an intimate-image report. Fixed text only: no
 * report content, names, ids or links leave the server. Skipped without NTFY_TOPIC. */
export function alertUrgentReport(): void {
  const topic = process.env.NTFY_TOPIC?.trim();
  if (!topic) return;
  runInBackground("reports", async () => {
    const base = (process.env.NTFY_URL?.trim() || "https://ntfy.sh").replace(/\/+$/, "");
    const token = process.env.NTFY_TOKEN?.trim();
    const res = await fetch(`${base}/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers: { Priority: "high", Title: "Urgent report", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: "Urgent report waiting in support@okjudge.com",
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
  });
}
