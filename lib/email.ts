/**
 * Sign-in code emails and "your case is ready" notices through Resend's HTTP
 * API, with plain fetch. Configured by RESEND_API_KEY and EMAIL_FROM; without
 * both, email sign-in is reported unavailable and no notice is sent. Never logs
 * addresses, links, codes or case text.
 */

import { emailCopy, loadLocales, t, type EmailCopy, type Lang } from "./i18n";
import { contactEmail } from "../app/site";
import { acceptLanguageTags, ENABLED, isLang, langDir, langOfTag, langTag, matchLang } from "./langs";
import { PALETTE as P } from "./palette";
import { friendText } from "./friends/label";

/** RESEND_API_URL points the local smoke tests at a fake sender. */
const resendUrl = () => process.env.RESEND_API_URL?.trim() || "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;
const SUPPORT_EMAIL = "support@okjudge.com";

type EmailContent = { subject: string; text: string; html: string; headers?: Record<string, string> };

export function emailConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim());
}

/** English email copy; other languages carry theirs in lib/locales. */
export const EMAIL_EN: EmailCopy = {
  signInCode: {
    subject: "Your Judge sign-in code",
    intro: "Enter this code to sign in:",
    expiry: "The code works once and expires in 10 minutes.",
    ignore: "If you didn't ask for this, you can ignore this email.",
  },
  caseReady: {
    subject: "They answered: your Judge verdict is ready",
    intro: "The other person told their side, and the judges have ruled on both accounts.",
    button: "See the verdict",
    note: "You're getting this because you started this case on Judge.",
  },
  passwordChanged: {
    subject: "Your Judge password was changed",
    intro: "Your Judge password was changed on {time}.",
    contact: "If that wasn't you, contact {email} right away.",
  },
  parentRequest: {
    subject: "{name} wants to use Judge",
    hi: "Hi,",
    intro:
      "{name} wants to use Judge and gave this address for a parent or guardian. Where they live, we need a parent's yes before their account can do anything.",
    note: "The links work for 14 days. If this wasn't meant for you, ignore it: the account is deleted after 30 days.",
  },
  parentApproved: {
    subject: "You approved {name}'s Judge account",
    intro: "{name} can now use Judge. You can withdraw your consent at any time:",
    button: "Withdraw",
    note: "Withdrawing locks the account, and it is deleted after 30 days unless you approve again.",
  },
};

/** The copy for `lang` once its locale is loaded, else English. */
function copy(lang: Lang): EmailCopy {
  return emailCopy(lang) ?? EMAIL_EN;
}

/** The opening html tag; right-to-left languages say so. */
function htmlTag(lang: Lang): string {
  return langDir(lang) === "rtl" ? `<html lang="${lang}" dir="rtl">` : `<html lang="${lang}">`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Posts one email to Resend. Throws on failure with `label` and the HTTP
 * status only: never the address, link, code or text. */
async function deliver(to: string, content: EmailContent, label: string, unconfigured: string): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) throw new Error(unconfigured);
  let res: Response;
  try {
    res = await fetch(resendUrl(), {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], ...content }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`${label} request failed: ${e instanceof Error ? e.name : "error"}`);
  }
  if (!res.ok) throw new Error(`${label} rejected: HTTP ${res.status}`);
}

/** The code email's language: `lang=tr` in the request URL's query (the apps
 * call `/api/auth/email-otp/send-verification-otp?lang=tr`), default English. */
export function langFromRequestUrl(url: string | undefined): Lang {
  if (!url) return "en";
  try {
    const lang = new URL(url, "http://localhost").searchParams.get("lang");
    return isLang(lang) ? lang : "en";
  } catch {
    return "en";
  }
}

/** The language of an email sent from a request: `lang` in the query, else
 * the first language of Accept-Language that the app is in (the apps send
 * no `lang` to routes other than sign-in), else English. */
export function langFromRequest(req: Request): Lang {
  const asked = langFromRequestUrl(req.url);
  if (asked !== "en") return asked;
  try {
    if (new URL(req.url, "http://localhost").searchParams.has("lang")) return "en";
  } catch {
    // fall through to the header
  }
  return matchLang(acceptLanguageTags(req.headers.get("accept-language") ?? ""));
}

/** The language a request names, by `lang` or by Accept-Language, or null
 * when it names none, so a caller can keep what it already stored. */
export function requestedLang(req: Request): Lang | null {
  let url: URL;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return null;
  }
  const asked = url.searchParams.get("lang");
  if (isLang(asked)) return asked;
  for (const tag of acceptLanguageTags(req.headers.get("accept-language") ?? "")) {
    const l = langOfTag(tag);
    if (l && ENABLED.includes(l)) return l;
  }
  return null;
}

export function signInCodeEmailContent(code: string, lang: Lang): EmailContent {
  const c = copy(lang).signInCode;
  const text = `${c.intro}

${code}

${c.expiry}
${c.ignore}
`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(c.intro)}</p>
<p style="font-family:'Courier New',monospace;font-size:32px;letter-spacing:8px;font-weight:bold;color:${P.terraInk};margin:0 0 24px">${escapeHtml(code)}</p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0">${escapeHtml(c.expiry)}<br>${escapeHtml(c.ignore)}</p>
</div></body></html>`;
  return { subject: c.subject, text, html };
}

/** Sends a sign-in code. Throws on failure; the message never contains the
 * address or code. */
export async function sendSignInCodeEmail({ to, code, lang }: { to: string; code: string; lang: Lang }): Promise<void> {
  await loadLocales();
  await deliver(to, signInCodeEmailContent(code, lang), "sign-in code email", "email sign-in is not configured");
}

/** The email after a password change. `at` is shown in UTC, in the reader's
 * language. */
export function passwordChangedEmailContent(lang: Lang, at: Date): EmailContent {
  const c = copy(lang).passwordChanged;
  const time = `${new Intl.DateTimeFormat(langTag(lang), { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(at)} UTC`;
  const intro = c.intro.replace("{time}", time);
  const contact = c.contact.replace("{email}", contactEmail() ?? SUPPORT_EMAIL);
  const text = `${intro}
${contact}
`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(intro)}</p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0">${escapeHtml(contact)}</p>
</div></body></html>`;
  return { subject: c.subject, text, html };
}

/** Tells the owner of an address that its password changed. Throws on
 * failure; the message never contains the address. */
export async function sendPasswordChangedEmail({ to, lang }: { to: string; lang: Lang }): Promise<void> {
  await loadLocales();
  await deliver(to, passwordChangedEmailContent(lang, new Date()), "password email", "email is not configured");
}

const NL = "\n";
const COMPANY_LINE ="Alazy Inc., 99 Earl St, Kingston, ON K7L 2G8";

const fill = (s: string, name: string) => s.replaceAll("{name}", name);

/** The parent's request: what Judge is, what it does for under 18s, and the
 * two links. The shared lines come from the page's strings (parent.*). */
export function parentRequestEmailContent(
  { name, approveUrl, declineUrl }: { name: string; approveUrl: string; declineUrl: string },
  lang: Lang,
): EmailContent {
  const c = copy(lang).parentRequest;
  name = name.trim() || t(lang, "parent.someone");
  const rules = (["parent.rule1", "parent.rule2", "parent.rule3", "parent.rule4"] as const).map((k) => t(lang, k));
  const support = contactEmail() ?? SUPPORT_EMAIL;
  const text = `${c.hi}

${fill(c.intro, name)}

${t(lang, "parent.what")}

${t(lang, "parent.rulesTitle")}
${rules.map((r) => `- ${r}`).join(NL)}

${t(lang, "parent.approve")}: ${approveUrl}
${t(lang, "parent.decline")}: ${declineUrl}

${c.note}

${support}
${COMPANY_LINE}
`;
  const button = (url: string, label: string, bg: string, fg: string) =>
    `<a href="${escapeHtml(url)}" style="display:inline-block;background:${bg};color:${fg};text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;font-size:15px;margin:0 8px 8px 0">${escapeHtml(label)}</a>`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(c.hi)}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(fill(c.intro, name))}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 16px">${escapeHtml(t(lang, "parent.what"))}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 8px">${escapeHtml(t(lang, "parent.rulesTitle"))}</p>
<ul style="font-size:16px;line-height:1.5;margin:0 0 24px;padding-inline-start:20px">${rules.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
<p style="margin:0 0 24px">${button(approveUrl, t(lang, "parent.approve"), P.terraInk, P.paper)}${button(declineUrl, t(lang, "parent.decline"), P.strata, P.ink)}</p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0 0 12px">${escapeHtml(c.note)}</p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0">${escapeHtml(support)}<br>${escapeHtml(COMPANY_LINE)}</p>
</div></body></html>`;
  return { subject: fill(c.subject, name), text, html };
}

/** The confirmation to the parent after approving, with the withdraw link. */
export function parentApprovedEmailContent({ name, withdrawUrl }: { name: string; withdrawUrl: string }, lang: Lang): EmailContent {
  const c = copy(lang).parentApproved;
  name = name.trim() || t(lang, "parent.someone");
  const support = contactEmail() ?? SUPPORT_EMAIL;
  const text = `${fill(c.intro, name)}
${c.button}: ${withdrawUrl}

${c.note}

${support}
`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px">${escapeHtml(fill(c.intro, name))}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(withdrawUrl)}" style="display:inline-block;background:${P.terraInk};color:${P.paper};text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;font-size:15px">${escapeHtml(c.button)}</a></p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0 0 12px">${escapeHtml(c.note)}</p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0">${escapeHtml(support)}</p>
</div></body></html>`;
  return { subject: fill(c.subject, name), text, html };
}

/** Sends the parent's request. Throws on failure; the message never
 * contains the address or links. */
export async function sendParentRequestEmail(
  { to, name, approveUrl, declineUrl, lang }: { to: string; name: string; approveUrl: string; declineUrl: string; lang: Lang },
): Promise<void> {
  await loadLocales();
  await deliver(to, parentRequestEmailContent({ name, approveUrl, declineUrl }, lang), "parent email", "email is not configured");
}

/** Sends the confirmation to a parent who approved. Same rules as above. */
export async function sendParentApprovedEmail(
  { to, name, withdrawUrl, lang }: { to: string; name: string; withdrawUrl: string; lang: Lang },
): Promise<void> {
  await loadLocales();
  await deliver(to, parentApprovedEmailContent({ name, withdrawUrl }, lang), "parent email", "email is not configured");
}

type Notice = { subject: string; intro: string; button: string; note: string };

function noticeContent(c: Notice, url: string, lang: Lang): EmailContent {
  const text = `${c.intro}\n\n${url}\n\n${c.note}\n`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px">${escapeHtml(c.intro)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${P.terraInk};color:${P.paper};text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;font-size:15px">${escapeHtml(c.button)}</a></p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0">${escapeHtml(c.note)}</p>
</div></body></html>`;
  return { subject: c.subject, text, html };
}

export function caseReadyEmailContent(url: string, lang: Lang): EmailContent {
  return noticeContent(copy(lang).caseReady, url, lang);
}

/** The other person wrote first: the owner is asked to write theirs. Reuses
 * the case screen's strings, so it reads in the case language. */
export function writeYoursEmailContent(url: string, lang: Lang): EmailContent {
  return noticeContent(
    {
      subject: t(lang, "case.write.emailSubject"),
      intro: t(lang, "case.write.leadAnswered"),
      button: t(lang, "case.write.submit"),
      note: copy(lang).caseReady.note,
    },
    url,
    lang,
  );
}

/** Sends the "your case is ready" notice. Throws on failure; the message
 * never contains the address or link. */
export async function sendCaseReadyEmail({ to, url, lang }: { to: string; url: string; lang: Lang }): Promise<void> {
  await loadLocales();
  await deliver(to, caseReadyEmailContent(url, lang), "case email", "email is not configured");
}

/** Sends the "they wrote, now write yours" notice. Throws on failure; the
 * message never contains the address or link. */
export async function sendWriteYoursEmail({ to, url, lang }: { to: string; url: string; lang: Lang }): Promise<void> {
  await loadLocales();
  await deliver(to, writeYoursEmailContent(url, lang), "case email", "email is not configured");
}

export type FriendEmailKind = "friendRequest" | "friendCase" | "friendAccepted";

const FRIEND_COPY = {
  friendRequest: ["email.friendRequest.subject", "email.friendRequest.intro", "email.friendRequest.button", "email.friendRequest.note"],
  friendCase: ["email.friendCase.subject", "email.friendCase.intro", "email.friendCase.button", "email.friendCase.note"],
  friendAccepted: ["email.friendAccepted.subject", "email.friendAccepted.intro", "email.friendAccepted.button", "email.friendAccepted.note"],
} as const;

/** A friend notice: the sender is shown as "Name (@username)", the subject names no one, and the footer
 * link and the List-Unsubscribe headers turn the friend emails off in one click. */
export function friendEmailContent(
  kind: FriendEmailKind,
  { displayName, username, url, unsubscribeUrl }: { displayName: string | null; username: string; url: string; unsubscribeUrl: string },
  lang: Lang,
): EmailContent {
  const [subject, intro, button, note] = FRIEND_COPY[kind];
  const c = {
    subject: t(lang, subject),
    intro: friendText(lang, intro, { displayName, username }),
    button: t(lang, button),
    note: t(lang, note),
  };
  const unsubscribe = t(lang, "email.friend.unsubscribe");
  const text = `${c.intro}\n\n${url}\n\n${c.note}\n${unsubscribe}: ${unsubscribeUrl}\n`;
  const html = `<!doctype html>${htmlTag(lang)}<body style="margin:0;padding:32px 16px;background:${P.ivory};font-family:Georgia,'Times New Roman',serif;color:${P.ink}">
<div style="max-width:480px;margin:0 auto;background:${P.paper};border:1px solid ${P.strata};border-radius:12px;padding:32px">
<p style="font-size:22px;margin:0 0 16px">Judge</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px">${escapeHtml(c.intro)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${P.terraInk};color:${P.paper};text-decoration:none;padding:12px 20px;border-radius:8px;font-family:Arial,sans-serif;font-size:15px">${escapeHtml(c.button)}</a></p>
<p style="font-size:13px;line-height:1.5;color:${P.muted};margin:0 0 8px">${escapeHtml(c.note)}</p>
<p style="font-size:13px;line-height:1.5;margin:0"><a href="${escapeHtml(unsubscribeUrl)}" style="color:${P.muted}">${escapeHtml(unsubscribe)}</a></p>
</div></body></html>`;
  return {
    subject: c.subject,
    text,
    html,
    headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

/** Sends a friend notice. Throws on failure; the message never contains the address or links. */
export async function sendFriendEmail(
  { to, kind, lang, ...rest }: { to: string; kind: FriendEmailKind; lang: Lang; displayName: string | null; username: string; url: string; unsubscribeUrl: string },
): Promise<void> {
  await loadLocales();
  await deliver(to, friendEmailContent(kind, rest, lang), "friend email", "email is not configured");
}

export type ReportMail = {
  id: string;
  reason: string;
  note: string | null;
  reporterId: string;
  /** verdict id, or "case/party" for a side. */
  target: string;
  /** The reported text as stored (anonymized). */
  text: string;
};

/** The report that goes to support. Plain text; intimate images are marked
 * urgent: the UK asks for them to be handled within 48 hours. */
export function reportEmailContent(r: ReportMail): EmailContent {
  const subject = `${r.reason === "intimate_image" ? "URGENT 48h: " : ""}Judge report ${r.id}: ${r.reason}`;
  const text = `Report ${r.id}
Reason: ${r.reason}
Target: ${r.target}
Reporter: ${r.reporterId}
Note: ${r.note ?? "(none)"}

${r.text}
`;
  return { subject, text, html: `<pre style="white-space:pre-wrap;font-family:monospace">${escapeHtml(text)}</pre>` };
}

/** Sends a report to support. Throws on failure; the message never contains the text. */
export async function sendReportEmail(r: ReportMail): Promise<void> {
  await deliver(SUPPORT_EMAIL, reportEmailContent(r), "report email", "email is not configured");
}
