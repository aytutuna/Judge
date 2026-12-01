import { unsubscribeFriendEmails } from "@/lib/friends/unsubscribe";
import { loadLocale, t } from "@/lib/i18n";
import { isLang, langDir } from "@/lib/langs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } as const;

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] ?? ch);

async function turnOff(url: URL): Promise<boolean> {
  try {
    return await unsubscribeFriendEmails(url.searchParams.get("t") ?? "");
  } catch (e) {
    console.error("[friends] unsubscribe failed:", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** GET /unsubscribe/friends?t=<token>&lang=<lang>: the footer link of a friend email. */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const asked = url.searchParams.get("lang");
  const lang = isLang(asked) ? asked : "en";
  await loadLocale(lang);
  const ok = await turnOff(url);
  const message = escapeHtml(t(lang, ok ? "email.friend.unsubscribed" : "email.friend.unsubscribeFailed"));
  const html = `<!doctype html>
<html lang="${lang}" dir="${langDir(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Judge</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f1e7; color: #1f1b16;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 440px; padding: 32px 24px; text-align: center; }
  p { margin: 0; font-size: 18px; line-height: 1.5; }
</style>
</head>
<body>
<main><p>${message}</p></main>
</body>
</html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", ...HEADERS } });
}

/** POST /unsubscribe/friends?t=<token>: the mail client's one-click unsubscribe (RFC 8058). */
export async function POST(req: Request): Promise<Response> {
  const ok = await turnOff(new URL(req.url));
  return new Response(null, { status: ok ? 200 : 400, headers: HEADERS });
}
