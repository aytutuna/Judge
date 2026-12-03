/** Posts a message to the owner's ntfy topic. Null when NTFY_TOPIC is unset. */
export function ntfySender(): ((title: string, body: string, priority: "high" | "default") => Promise<void>) | null {
  const topic = process.env.NTFY_TOPIC?.trim();
  if (!topic) return null;
  return async (title, body, priority) => {
    const base = (process.env.NTFY_URL?.trim() || "https://ntfy.sh").replace(/\/+$/, "");
    const token = process.env.NTFY_TOKEN?.trim();
    const res = await fetch(`${base}/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers: { Priority: priority, Title: title, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body,
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
  };
}
