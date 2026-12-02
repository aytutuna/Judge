/**
 * Website screenshots of the iPhone's screenshot states, for side by side
 * comparison with mobile/ios/scripts/check.sh output.
 *
 *   npx tsx scripts/web-shots.ts <out dir> [--only home,case_] [--lang en,tr] [--base http://localhost:3000]
 *
 * Starts `next dev` on a free port with a throwaway database (unless --base
 * is given), drives the installed Chrome at the iPhone 17 viewport and mocks
 * every /api call from mobile/shared/fixtures/verdicts.json, so no server
 * state, key or account is involved. Files are named like the iPhone's:
 * home_en.png, verdict_win_a_self_tr.png, friends_en_dark.png.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { installMocks } from "./web-shots-mocks";
import { jobsFor, type Job } from "./web-shots-states";

const ROOT = resolve(__dirname, "..");
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? "") : null;
};
const OUT = resolve(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? join(ROOT, ".scratch", "web-shots"));
const only = (flag("only") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const langFilter = (flag("lang") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const baseFlag = flag("base");

const VIEWPORT = { width: 402, height: 874 };

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}

async function waitFor(url: string, ms: number): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    if (Date.now() > end) throw new Error(`${url} did not come up`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
  else child.kill("SIGTERM");
}

async function startServer(dataDir: string): Promise<{ base: string; stop: () => void }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: `file:${join(dataDir, "shots.db").replace(/\\/g, "/")}`,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: "development",
  };
  // Verdicts the /v/ pages read are stored first; the dev server only reads them.
  const seed = spawnSync(process.execPath, [join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), join(ROOT, "scripts", "web-shots-seed.ts")], {
    cwd: ROOT,
    env,
    stdio: "inherit",
  });
  if (seed.status !== 0) throw new Error("seeding the throwaway database failed");
  const child = spawn(process.execPath, [join(ROOT, "node_modules", "next", "dist", "bin", "next"), "dev", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", () => {});
  child.stderr?.on("data", (d: Buffer) => {
    if (process.env.WEB_SHOTS_DEBUG) process.stderr.write(`[next] ${d}`);
  });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/api/health`, 120_000);
  return { base, stop: () => killTree(child) };
}

/** The dev server compiles a route on its first visit and reloads the page when it is done; do that before any shot. */
async function warm(browser: Browser, base: string, jobs: Job[]): Promise<void> {
  const page = await browser.newPage();
  for (const path of new Set(jobs.map((j) => j.path))) {
    await page.goto(base + path, { waitUntil: "load", timeout: 120_000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  await page.close();
}

async function run(browser: Browser, base: string, jobs: Job[]): Promise<string[]> {
  const problems: string[] = [];
  await warm(browser, base, jobs);
  for (const job of jobs) {
    const file = join(OUT, `${job.file}.png`);
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      locale: { tr: "tr-TR", ar: "ar", hi: "hi-IN", ja: "ja-JP", en: "en-US" }[job.lang],
      colorScheme: job.dark ? "dark" : "light",
      reducedMotion: "reduce",
    });
    await ctx.addInitScript(
      ([lang, dark, gameOff]) => {
        try {
          localStorage.setItem("verdict-lang", lang);
          localStorage.setItem("verdict-theme", dark ? "dark" : "light");
          if (gameOff) localStorage.setItem("verdict-game", "off");
        } catch {
          // storage blocked
        }
      },
      [job.lang, Boolean(job.dark), Boolean(job.gameOff)] as const,
    );
    // The home court is picked at random; with the last venue set to the beach and pickVenue getting a random of 0, the pick is the basketball court, as in the iPhone's states.
    if (job.path === "/" && !job.file.startsWith("age-")) {
      await ctx.addInitScript(() => {
        const random = Math.random;
        Math.random = () => (new Error().stack?.includes("pickVenue") ? 0 : random());
        try {
          localStorage.setItem("judge-venue-last", "beach");
        } catch {
          // storage blocked
        }
      });
    }
    // The dev server's own overlay is not part of the site.
    await ctx.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const s = document.createElement("style");
        s.textContent = "nextjs-portal{display:none!important}";
        document.head.appendChild(s);
      });
    });
    const page = await ctx.newPage();
    const unmocked: string[] = [];
    await installMocks(page, job, unmocked);
    if (process.env.WEB_SHOTS_DEBUG) {
      page.on("console", (m) => console.log(`  console ${m.type()}: ${m.text().slice(0, 200)}`));
      page.on("request", (r) => r.url().includes("/api/") && console.log(`  ${r.method()} ${new URL(r.url()).pathname}`));
    }
    page.on("pageerror", (e) => problems.push(`${job.file}: page error: ${e.message}`));
    try {
      await page.goto(base + job.path, { waitUntil: "load", timeout: 90_000 });
      if (job.drive) {
        await page.waitForTimeout(2000);
        await job.drive(page, job);
      }
      await page.waitForTimeout(job.settleMs ?? 700);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      if (wide > VIEWPORT.width) problems.push(`${job.file}: page is ${wide}px wide, wider than the ${VIEWPORT.width}px screen`);
      if (job.fullPage) {
        // A tall viewport instead of Playwright's full-page capture, which shrinks long mobile pages.
        const high = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width: VIEWPORT.width, height: Math.min(Math.max(high, VIEWPORT.height), 6000) });
        await page.waitForTimeout(400);
      }
      await page.screenshot({ path: file, animations: "disabled" });
      console.log(`saved ${job.file}.png`);
    } catch (e) {
      problems.push(`${job.file}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      await page.screenshot({ path: file }).catch(() => {});
    }
    for (const u of unmocked) problems.push(`${job.file}: unmocked ${u}`);
    await ctx.close();
  }
  return problems;
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const dataDir = mkdtempSync(join(tmpdir(), "judge-web-shots-"));
  let stop = () => {};
  let base = baseFlag ?? "";
  try {
    if (!baseFlag) {
      const server = await startServer(dataDir);
      base = server.base;
      stop = server.stop;
    }
    let jobs = await jobsFor();
    if (only.length) jobs = jobs.filter((j) => only.some((o) => j.file.startsWith(o)));
    if (langFilter.length) jobs = jobs.filter((j) => langFilter.includes(j.lang));
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    const problems = await run(browser, base, jobs);
    await browser.close();
    console.log(`\n${jobs.length} shots in ${OUT}`);
    for (const p of problems) console.log(`PROBLEM ${p}`);
  } finally {
    stop();
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // the database may still be open for a moment
    }
  }
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
