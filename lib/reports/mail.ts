/**
 * Sends a report to support. A failure is logged and goes to Sentry, the row
 * keeps emailed_at empty, and resendUnsentReports (run from the server's
 * periodic sweep) tries it again, intimate images first. Server only.
 */

import { alertSentry } from "@/lib/alert";
import { getDb } from "@/lib/db";
import { workerEnv } from "@/lib/worker-env";
import { sendReportEmail } from "@/lib/email";
import { ensureReportTables, getReport, markEmailed, type ReportRow } from "./db";
import { reportContent } from "./text";

async function noteFailure(e: unknown): Promise<void> {
  const message = e instanceof Error ? e.message : String(e);
  console.error("[reports] email failed:", message);
  if (workerEnv()) return alertSentry("alert", "report_email", message);
  if (!process.env.SENTRY_DSN) return;
  try {
    const Sentry = await import("@sentry/nextjs");
    Sentry.captureException(e instanceof Error ? e : new Error(String(e)));
  } catch {
    // Reporting the failure must not fail anything else.
  }
}

/** Returns whether the email went out. */
export async function deliverReport(report: ReportRow): Promise<boolean> {
  try {
    const { label, text } = await reportContent(report.target);
    await sendReportEmail({
      id: report.id,
      reason: report.reason,
      note: report.note,
      reporterId: report.reporterId,
      target: label,
      text,
    });
    await markEmailed(report.id);
    return true;
  } catch (e) {
    await noteFailure(e);
    return false;
  }
}

/** Reports whose email never went out, urgent ones first. Returns how many were sent. */
export async function resendUnsentReports(limit = 20): Promise<number> {
  await ensureReportTables();
  const db = await getDb();
  const rs = await db.execute({
    sql: `SELECT id FROM reports WHERE emailed_at IS NULL AND status = 'open'
          ORDER BY reason = 'intimate_image' DESC, created_at LIMIT ?`,
    args: [limit],
  });
  let sent = 0;
  for (const r of rs.rows) {
    const report = await getReport(String(r.id));
    if (report && (await deliverReport(report))) sent += 1;
  }
  return sent;
}
