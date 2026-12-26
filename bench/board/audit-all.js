#!/usr/bin/env node
// audit.js over many session dirs at once, for a regression pass after a placement change: the dirs run side by side
// (each audit is its own process, as audit.js keeps one look and one board in module state), then one line per take.
//   node bench/board/audit-all.js [--jobs 6] [--root <dir>] [--out <dir>] <session dir>[:<name>[:<baseline name>]]...
// <session dir> is relative to --root; its audit goes to <out>/<name> (default: the dir's path with "/" as "-").
// With a baseline name, the take's replay fields (*_now) are compared with <out>/<baseline>/audit.json and only the
// differences print, so a pass that changed nothing ends in "changed 0". Exit 1 when an audit failed to run.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AUDIT = fileURLToPath(new URL("./audit.js", import.meta.url));

/** The arguments as {jobs, root, out, dirs: [{dir, name, base}]}. */
export function parse(argv) {
  const o = { jobs: 6, root: ".", out: "audit", dirs: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = /^--(jobs|root|out)$/.exec(argv[i])?.[1];
    if (flag) { o[flag] = flag === "jobs" ? Number(argv[++i]) : argv[++i]; continue; }
    if (argv[i].startsWith("--")) throw new Error(`unknown option ${argv[i]}`);
    const [dir, name, base] = argv[i].split(":");
    o.dirs.push({ dir, name: name || dir.replace(/^\/+|\/+$/g, "").replace(/\//g, "-"), base: base || null });
  }
  if (!Number.isInteger(o.jobs) || o.jobs < 1) throw new Error("--jobs takes a whole number from 1");
  if (!o.dirs.length) throw new Error("name at least one session dir");
  const twice = o.dirs.map((d) => d.name).find((n, i, a) => a.indexOf(n) !== i);
  if (twice) throw new Error(`two session dirs write to ${twice}: give one another name`);
  return o;
}

/** Replay fields that differ between a baseline's rows and this pass's, take by take. */
export function changes(before, after) {
  const out = [];
  for (const b of before) {
    const a = after.find((x) => x.take === b.take);
    if (!a) { out.push({ take: b.take, field: "take", before: "audited", after: "missing" }); continue; }
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)].filter((x) => x.endsWith("_now")))) {
      if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) out.push({ take: b.take, field: k, before: b[k], after: a[k] });
    }
  }
  return out;
}

/** Runs `work` over `items`, `jobs` at a time; results keep the items' order. */
export async function pool(items, jobs, work) {
  const out = Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i]); }
  }));
  return out;
}

const audit = (session, out) => new Promise((done) => {
  const child = spawn(process.execPath, [AUDIT, session, out], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
  child.on("close", (code) => done(code === 0 ? null : /^\w*Error.*/m.exec(err)?.[0] || `exit ${code}`));
});

async function main() {
  const o = parse(process.argv.slice(2)), t0 = Date.now(), short = (v) => (JSON.stringify(v) ?? "none").slice(0, 100);
  const read = (name) => JSON.parse(readFileSync(join(o.out, name, "audit.json"), "utf8"));
  mkdirSync(o.out, { recursive: true });
  const errors = await pool(o.dirs, o.jobs, (d) => audit(resolve(o.root, d.dir), resolve(o.out, d.name)));
  let takes = 0, passed = 0, changed = 0, failed = 0;
  o.dirs.forEach((d, i) => {
    if (errors[i]) { failed++; console.log(`${d.name} AUDIT FAILED ${errors[i]}`); return; }
    const rows = read(d.name);
    takes += rows.length; passed += rows.filter((r) => r.pass).length;
    if (!d.base) { for (const r of rows) console.log(`${d.name} ${r.take} ${r.pass ? "P" : `F ${r.fail_why.join("; ").slice(0, 160)}`}`); return; }
    for (const c of changes(read(d.base), rows)) { changed++; console.log(`${d.name} ${c.take} ${c.field}: ${short(c.before)} => ${short(c.after)}`); }
  });
  console.log(`takes ${takes}, pass as tested ${passed}${o.dirs.some((d) => d.base) ? `, changed ${changed}` : ""}, audits failed ${failed}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
