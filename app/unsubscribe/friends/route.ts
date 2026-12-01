import { isFriendUnsubscribeToken, unsubscribeFriendEmails } from "@/lib/friends/unsubscribe";
import { loadLocale, t, type Lang } from "@/lib/i18n";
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

function page(lang: Lang, status: number, body: string): Response {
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
  button { font: inherit; font-size: 18px; padding: 12px 24px; border: 0; border-radius: 10px; background: #1f1b16; color: #f6f1e7; cursor: pointer; }
</style>
</head>
<body>
<main>${body}</main>
</body>
</html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...HEADERS } });
}

async function langOf(url: URL): Promise<Lang> {
  const asked = url.searchParams.get("lang");
  const lang = isLang(asked) ? asked : "en";
  await loadLocale(lang);
  return lang;
}

/**
 * GET /unsubscribe/friends?t=<token>&lang=<lang>: the footer link of a friend
 * email. It only shows a button: mail scanners open links before the person
 * does, so changing anything here would switch the emails off unread.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const lang = await langOf(url);
  if (!isFriendUnsubscribeToken(url.searchParams.get("t") ?? "")) {
    return page(lang, 400, `<p>${escapeHtml(t(lang, "email.friend.unsubscribeFailed"))}</p>`);
  }
  const action = escapeHtml(`${url.pathname}${url.search}`);
  return page(lang, 200, `<form method="post" action="${action}"><button type="submit">${escapeHtml(t(lang, "email.friend.unsubscribe"))}</button></form>`);
}

/**
 * POST /unsubscribe/friends?t=<token>: the button on the page above, and the
 * mail client's one-click unsubscribe (RFC 8058, which sends no Accept for
 * HTML and wants an empty answer).
 */
export async function POST(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const ok = await turnOff(url);
  if (!(req.headers.get("accept") ?? "").includes("text/html")) return new Response(null, { status: ok ? 200 : 400, headers: HEADERS });
  const lang = await langOf(url);
  return page(lang, ok ? 200 : 400, `<p>${escapeHtml(t(lang, ok ? "email.friend.unsubscribed" : "email.friend.unsubscribeFailed"))}</p>`);
}
