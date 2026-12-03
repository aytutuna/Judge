// Deploys the Worker with its non-ASCII text written as UTF-8. wrangler's own
// bundling step escapes every character from U+0080 up as \uXXXX (six bytes), which
// pushes the upload over the 63.9 MiB limit once all the locale files are in.
// So: bundle with --dry-run, rewrite the escapes, then upload that file as it is.
//
//   node scripts/cf-deploy.mjs [-e staging] [--dry-run]
//
// Other arguments go to wrangler deploy. Nothing from U+0080 up is syntax, so the
// escapes can be rewritten wherever they appear; "\\" is skipped so an escaped
// backslash before a u stays as it is, and lone surrogates, U+2028 and U+2029 stay escaped.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";

const OUT = ".wrangler/utf8";
const MAX = 63 * 1024 * 1024;
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const run = (extra) => spawnSync("npx", ["wrangler", "deploy", ...args.filter((a) => a !== "--dry-run"), ...extra], { stdio: "inherit", shell: true }).status ?? 1;

export function unescapeNonAscii(text) {
  const re = /\\\\|\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})|\\u([0-9a-f]{4})/gi;
  return text.replace(re, (m, hi, lo, one) => {
    if (hi) return String.fromCodePoint(0x10000 + ((parseInt(hi, 16) - 0xd800) << 10) + (parseInt(lo, 16) - 0xdc00));
    if (one === undefined) return m;
    const c = parseInt(one, 16);
    return c < 0x80 || c === 0x2028 || c === 0x2029 || (c >= 0xd800 && c <= 0xdfff) ? m : String.fromCharCode(c);
  });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/").split("/").pop())) {
  rmSync(OUT, { recursive: true, force: true });
  if (run(["--dry-run", "--outdir", OUT])) process.exit(1);
  writeFileSync(`${OUT}/worker.js`, unescapeNonAscii(readFileSync(`${OUT}/worker.js`, "utf8")));
  const size = statSync(`${OUT}/worker.js`).size;
  console.log(`worker.js is ${(size / 1048576).toFixed(1)} MiB after the rewrite`);
  if (size > MAX) {
    console.error("over the size budget");
    process.exit(1);
  }
  process.exit(dry ? 0 : run(["--no-bundle", `${OUT}/worker.js`]));
}
