#!/usr/bin/env node
// The everyday-tasks benchmark on openskydive.bot: ten recorded Mac tasks, OpenSkydive vs Skydive (ChatGPT
// app) vs Freefall, one kept take each (OpenSkydive: the median of its round's takes), pass by independent readback.
//   node bench/site-everyday.js <summary.json> [--clips <dir>] [--upload] [--media <URL/>]
// <summary.json> is what bench/compare-video/summary.js wrote. --clips <dir> holds the public side-by-side
// clips (<scenario>.mp4, compose.js --dest): their last frames become the posters in site/assets/bench/everyday/,
// and with --upload each clip goes to MEDIA_BUCKET as <scenario>-<hash of the file>.mp4 (never over an existing object); names go to bench/results/everyday-media.json.
// Writes bench/results/everyday.json and site/benchmarks/everyday.json (the same file), site/benchmarks/everyday.md,
// the overview and one page per scenario in every site language, and the generated blocks of sitemap.xml and
// llms.txt. Reasons beside a take come from bench/results/everyday-notes.json. Text: bench/site-strings-everyday*.js.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { EVERYDAY } from "./site-strings-everyday.js";
import { markdown, overviewPage, scenarioPage } from "./site-everyday-page.js";
import { loadCost } from "./everyday-cost.js";

const ROOT = new URL("../", import.meta.url).pathname;
const SITE = `${ROOT}site/`;
export const ORIGIN = "https://openskydive.bot";
export const REPO = "https://github.com/Mars-CRM-Agent/OpenSkydive";
export const PAGE = "benchmarks-everyday.html";
export const page = (dir, id) => `${ORIGIN}/${dir}${id ? `benchmarks-everyday-${id}.html` : PAGE}`;
export const TOOLS = ["osd", "skydive", "freefall"];
// Videos live beside the site, outside the rsync'd site/ prefix (site/README.md "Assets").
const MEDIA_BUCKET = "gs://mars-crm-public-media/openskydive-media/compare-20261217/";
const MEDIA_URL = "https://storage.googleapis.com/mars-crm-public-media/openskydive-media/compare-20261217/";
const POSTERS = "assets/bench/everyday/";
const sec = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);
const plain = (x) => x.replace(/`/g, "");
// The label the videos' scoreboard shows (compose.js outcome()): a pass found by a slow readback (over 1 s) is
// shown in whole seconds with ± that readback's length.
// The reminder readback queries Reminders at most every 5 s since bench commit 8fa7156 (back-to-back Apple events kept
// Reminders from showing a new reminder), so a reminder pass recorded after it is good to ±5 s.
const SLOW_READBACK = { reminder: { since: "2026-12-18T19:45:10Z", s: 5 } };
const resolution = (r) => {
  const slow = SLOW_READBACK[r.scenario];
  const s = Math.max(r.readback_ms > 1000 ? Math.ceil(r.readback_ms / 1000) : 0, slow && r.started_at >= slow.since ? slow.s : 0);
  return r.pass && s ? s : null;
};
const label = (r) => (resolution(r) ? `${Math.round(r.ms / 1000)} s ±${resolution(r)}` : `${sec(r.ms).toFixed(1)} s`);
// Freefall's way of handling its confirmations in a take, and the round it belongs to.
export const confirmMode = (r) => (r.tool !== "freefall" ? null : /confirmations off/i.test(r.confirm_policy ?? "") ? "off" : /harness clicks/i.test(r.confirm_policy ?? "") ? "harness" : "unanswered");
const toolRound = (r) => r.round ?? (r.tool === "freefall" ? { off: 4, harness: 3, unanswered: 1 }[confirmMode(r)] : 1);
export function median(xs) {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const k = v.length >> 1;
  return Math.round((v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2) * 10) / 10;
}
const dates = (xs) => [...new Set(xs.map((x) => x?.slice(0, 10)).filter(Boolean))].sort();
const span = (ds) => (ds.length > 1 ? `${ds[0]} – ${ds.at(-1)}` : ds[0] ?? "");

// A clip is named by its content, <scenario>-<8 hex of the file's SHA-1>, so any new cut (another take, another blur)
// gets a new name and an uploaded object is never replaced. The names of the published clips are kept in
// bench/results/everyday-media.json; --clips <dir> recomputes them from the files.
const MANIFEST = `${ROOT}bench/results/everyday-media.json`;
let NAMES = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};
const clipName = (sum, id) => {
  const v = NAMES[id];
  return (typeof v === "string" ? v : v?.clip) ?? `${id}-unpublished`;
};
const clipDuration = (id) => (typeof NAMES[id] === "object" ? NAMES[id]?.duration_s ?? null : null);
const isoDuration = (sec) => {
  if (sec == null) return null;
  const n = Math.max(1, Math.round(sec)), m = Math.floor(n / 60), s = n % 60;
  return `PT${m ? `${m}M` : ""}${s || !m ? `${s}S` : ""}`;
};
const fileName = (id, file) => `${id}-${createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 8)}`;
const fileDuration = (file) => Math.round(Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { encoding: "utf8" }).trim()) * 10) / 10;

// Which rounds a tool's kept takes come from: [{round, ids}], newest round first.
const split = (results, tool) => [...new Set(results.filter((r) => r.tool === tool).map((r) => r.round))].sort((a, b) => b - a)
  .map((n) => ({ round: n, ids: results.filter((r) => r.tool === tool && r.round === n).map((r) => r.scenario_id) }));
// The metrics with task names in L's language (the page text formats them).
export const named = (m, L) => ({ ...m, osdSplit: m.osdSplit.map((p) => ({ ...p, names: p.ids.map((id) => L.scen[id][0]) })),
  ffSplit: m.ffSplit.map((p) => ({ ...p, names: p.ids.map((id) => L.scen[id][0]) })),
  na: (m.na ?? []).map((x) => ({ ...x, name: L.tool[x.tool], task: L.scen[x.id][0] })) });

// A take marked Not applicable (bench/results/everyday-not-applicable.json) stays published as recorded but leaves
// its tool's score: passes, total and median count the applicable takes only.
const NA_FILE = `${ROOT}bench/results/everyday-not-applicable.json`;
export const applies = (r) => !r.not_applicable;

export function dataset(sum, notes, media, na = existsSync(NA_FILE) ? JSON.parse(readFileSync(NA_FILE, "utf8")) : {}) {
  const EN = EVERYDAY.en, round = sum.round;
  const note = (r) => notes[`${r.take}@${r.started_at}`];
  const naOf = (r) => { const x = na[`${r.scenario}-${r.tool}`]; return x ? { since: x.since, reason: x.en, reason_i18n: { en: x.en, "zh-CN": x["zh-CN"], "zh-TW": x["zh-TW"] } } : null; };
  const results = sum.results.map((r) => ({
    tool: r.tool, tool_name: EN.tool[r.tool], version: r.version, model: r.model,
    input_mode: r.tool === "osd" ? "api" : r.input_route === "voice" ? "voice" : "typed",
    scenario_id: r.scenario, instruction: sum.instructions[r.scenario], readback_criterion: plain(EN.scen[r.scenario][1]),
    pass: r.pass, seconds: sec(r.ms), ms: r.ms, timeout_s: r.timeout_s, time_label: label(r),
    readback_resolution_seconds: resolution(r),
    speech_seconds: r.tool === "skydive" ? sec(r.speech_ms) : null,
    reason: note(r)?.en ?? `Readback: ${r.readback}`, reason_i18n: note(r) ?? null, readback: r.readback,
    confirmations: confirmMode(r), confirm_policy: r.confirm_policy,
    would_confirm: r.would_confirm, would_confirm_count: confirmMode(r) === "off" ? r.would_confirm?.length ?? null : null,
    video_url: `${media}${clipName(sum, r.scenario)}.mp4`, page_url: page("", r.scenario),
    round: toolRound(r), recorded_at: r.started_at, ...(naOf(r) && { not_applicable: naOf(r) }),
    ...(r.reps?.length > 1 && { takes_in_round: r.reps.map((x) => ({ pass: x.pass, seconds: sec(x.ms), recorded_at: x.started_at })) }),
  }));
  const tools = TOOLS.map((t) => {
    const all = results.filter((r) => r.tool === t), rs = all.filter(applies);
    return { id: t, name: EN.tool[t], versions: [...new Set(all.map((r) => r.version))], models: [...new Set(all.map((r) => r.model))],
      input_mode: all[0]?.input_mode, input: EN.input[t], round: t === "osd" ? round : 1, recorded: dates(all.map((r) => r.recorded_at)),
      passes: rs.filter((r) => r.pass).length, total: rs.length, not_applicable: all.length - rs.length, median_pass_seconds: median(rs.filter((r) => r.pass).map((r) => r.seconds)) };
  });
  const history = sum.history.map((h) => ({ round: h.round, passes: h.passes, takes: h.takes, takes_per_task: h.reps ?? 1, versions: h.versions, models: h.models,
    results: Object.fromEntries(Object.entries(h.results).map(([id, x]) => [id, { pass: x.pass, seconds: sec(x.ms) }])) }));
  const scenarios = sum.scenarios.map((id) => ({ id, title: EN.scen[id][0], instruction: sum.instructions[id], readback_criterion: plain(EN.scen[id][1]),
    page_url: page("", id), clip: clipName(sum, id), video_url: `${media}${clipName(sum, id)}.mp4`, poster_url: `${ORIGIN}/${POSTERS}${clipName(sum, id)}.jpg`,
    duration_seconds: clipDuration(id), duration: isoDuration(clipDuration(id)),
    results: results.filter((r) => r.scenario_id === id).map(({ tool, pass, seconds, time_label, reason, not_applicable }) => ({ tool, pass, seconds, time_label, reason, ...(not_applicable && { not_applicable }) })),
    openskydive_history: history.map((h) => ({ round: h.round, ...(h.results[id] ?? { pass: null, seconds: null }) })) }));
  const osd = tools.find((t) => t.id === "osd"), base = results.filter((r) => r.tool !== "osd");
  const ranked = [...tools].sort((a, b) => b.passes - a.passes || (a.median_pass_seconds ?? 1e9) - (b.median_pass_seconds ?? 1e9));
  const m = { n: scenarios.length, round, osdReps: sum.history.at(-1)?.reps ?? 1, osdDates: span(osd.recorded), baseDates: span(dates(base.map((r) => r.recorded_at))),
    osdBuilds: osd.versions, osdModels: osd.models, osdSplit: split(results, "osd"), ffSplit: split(results, "freefall"), ranked: ranked.map((t) => ({ name: t.name, passes: t.passes, total: t.total, median: t.median_pass_seconds })),
    na: results.filter((r) => !applies(r)).map((r) => ({ tool: r.tool, id: r.scenario_id, since: r.not_applicable.since })) };
  const discarded = [];
  for (const x of sum.discarded) {
    const row = discarded.find((y) => y.tool === x.tool && y.reason === x.category) ?? discarded[discarded.push({ tool: x.tool, reason: x.category, takes: 0, recorded: 0 }) - 1];
    row.takes++; if (x.recorded) row.recorded++;
  }
  discarded.sort((a, b) => TOOLS.indexOf(a.tool) - TOOLS.indexOf(b.tool) || b.takes - a.takes);
  return {
    schema: "openskydive-everyday-benchmark/1",
    name: "OpenSkydive everyday-tasks benchmark: OpenSkydive vs Skydive (ChatGPT app) vs Freefall on 10 recorded macOS tasks",
    summary: EN.sentence(named(m, EN)), page: page(""), json: `${ORIGIN}/benchmarks/everyday.json`, markdown: `${ORIGIN}/benchmarks/everyday.md`,
    date_modified: sum.date, round,
    method: { same_instruction: true, takes_per_tool_and_task: { osd: m.osdReps, skydive: 1, freefall: 1 }, kept_take: "the only take; for a round with several takes per task, the median take (a FAIL counts as slower than any pass), never the fastest", timeout_s: 180, readback_interval_ms: 250,
      pass: "independent readback of the app state; a tool's own answer never counts",
      time: "seconds from the end of the instruction (OpenSkydive: the request; Freefall: Return; Skydive: the end of the spoken sentence) to the start of the first passing readback; a FAIL shows when the take ended (180 s cap, or 10 s after the tool said it was done)",
      inputs: Object.fromEntries(TOOLS.map((t) => [t, EN.input[t]])), notes: EN.m,
      scenario_source: "examples OpenAI and the press showed for Skydive at its launch (December 2026), not usage data" },
    tools, scenarios, results, openskydive_history: history,
    discarded_takes_by_reason: discarded,
    environment: { ...sum.environment, scripts_commit: sum.scripts_commit },
    reproduce: { harness: `${REPO}/tree/main/bench/compare-video`, scenarios: `${REPO}/tree/main/bench/compare-video/scenarios`,
      take: "node bench/compare-video/take.js <scenario> <osd|skydive|freefall> --out <dir>",
      summary: "node bench/compare-video/summary.js --base <first round dir> --round <n>=<dir>... --out summary.json",
      site: "node bench/site-everyday.js summary.json --clips <public clip dir> --upload" },
    videos: { note: "one real run per tool (OpenSkydive: its median take of the round), side by side, synced at the instruction, not sped up; personal text and OpenSkydive's voice bar blurred; no dark variant",
      base_url: media },
    limits: EN.l(named(m, EN)), metrics: m,
    ...(loadCost() && { cost: loadCost() }), // bench/everyday-cost.js: cost per task
  };
}

// Posters from the clips' last frames; with upload, clips to the bucket under their round's name.
function media(clips, d, upload) {
  mkdirSync(`${SITE}${POSTERS}`, { recursive: true });
  for (const s of d.scenarios) {
    const clip = `${clips}/${s.id}.mp4`, name = s.clip;
    if (!existsSync(clip)) throw new Error(`missing clip ${clip}`);
    for (const old of readdirSync(`${SITE}${POSTERS}`).filter((f) => f.startsWith(`${s.id}-`) && f !== `${name}.jpg`)) rmSync(`${SITE}${POSTERS}${old}`);
    execFileSync("ffmpeg", ["-v", "error", "-sseof", "-0.2", "-i", clip, "-frames:v", "1", "-update", "1", "-q:v", "4", "-y", `${SITE}${POSTERS}${name}.jpg`]);
    if (!upload) continue;
    const dst = `${MEDIA_BUCKET}${name}.mp4`;
    let there = true;
    try { execFileSync("gcloud", ["storage", "objects", "describe", dst], { stdio: "ignore" }); } catch { there = false; }
    if (there) { console.log(`kept ${dst} (already there; a new round gets a new name)`); continue; }
    execFileSync("gcloud", ["storage", "cp", clip, dst, "--content-type=video/mp4", "--cache-control=public, max-age=86400"], { stdio: "inherit" });
  }
}

// Replace the block between two marker lines, or put it before `before` the first time.
export function block(file, start, end, body, before) {
  const src = readFileSync(file, "utf8"), i = src.indexOf(start), j = src.indexOf(end);
  const text = `${start}\n${body}\n${end}`;
  const out = i >= 0 && j > i ? src.slice(0, i) + text + src.slice(j + end.length) : src.replace(before, `${text}\n${before}`);
  writeFileSync(file, out);
}

export function sitemap(d) {
  const alt = (id) => ["en", "zh-CN", "zh-TW"].map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${page(l === "en" ? "" : `${l}/`, id)}"/>`).join("\n")
    + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${page("", id)}"/>`;
  return [null, ...d.scenarios.map((s) => s.id)].flatMap((id) => ["", "zh-CN/", "zh-TW/"].map((dir) => `  <url>
    <loc>${page(dir, id)}</loc><lastmod>${d.date_modified}</lastmod><priority>${id ? (dir ? "0.5" : "0.6") : dir ? "0.6" : "0.7"}</priority>
${alt(id)}
  </url>`)).join("\n");
}

export function llms(d) {
  const top = `- [10 everyday Mac tasks on video: OpenSkydive vs Skydive vs Freefall](${d.page}): ${d.summary} One page per task with the instruction, the readback, each tool's result and the side-by-side video. Machine-readable: [everyday.json](${d.json}) (one row per take: tool, version, model, input mode, scenario, instruction, readback criterion, pass, seconds, reason, video URL, page URL, round, recorded_at) and [everyday.md](${d.markdown}).`;
  const rows = d.scenarios.map((s) => `  - [${s.title}](${s.page_url}): ${s.results.map((r) => `${d.tools.find((t) => t.id === r.tool).name} ${r.not_applicable ? `N/A since v${r.not_applicable.since} (recorded ${r.pass ? "PASS" : "FAIL"} ${r.seconds} s)` : `${r.pass ? "PASS" : "FAIL"} ${r.seconds} s`}`).join(", ")}`);
  return [top, ...rows].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
  const sum = JSON.parse(readFileSync(args[0], "utf8"));
  const notes = JSON.parse(readFileSync(`${ROOT}bench/results/everyday-notes.json`, "utf8"));
  if (flag("--clips")) {
    NAMES = Object.fromEntries(sum.scenarios.map((id) => {
      const f = `${flag("--clips")}/${id}.mp4`;
      return [id, { clip: fileName(id, f), duration_s: fileDuration(f) }];
    }));
    writeFileSync(MANIFEST, JSON.stringify(NAMES, null, 1) + "\n");
  }
  const d = dataset(sum, notes, flag("--media") ?? MEDIA_URL);
  if (flag("--clips")) media(flag("--clips"), d, args.includes("--upload"));
  const json = JSON.stringify(d, null, 1) + "\n";
  writeFileSync(`${ROOT}bench/results/everyday.json`, json);
  writeFileSync(`${SITE}benchmarks/everyday.json`, json);
  writeFileSync(`${SITE}benchmarks/everyday.md`, markdown(d));
  for (const L of Object.values(EVERYDAY)) {
    writeFileSync(`${SITE}${L.dir}${PAGE}`, overviewPage(L, d, SITE));
    for (const s of d.scenarios) writeFileSync(`${SITE}${L.dir}benchmarks-everyday-${s.id}.html`, scenarioPage(L, d, s, SITE));
  }
  block(`${SITE}sitemap.xml`, "  <!-- everyday:start (bench/site-everyday.js) -->", "  <!-- everyday:end -->", sitemap(d), "</urlset>");
  block(`${SITE}llms.txt`, "<!-- everyday:start (bench/site-everyday.js) -->", "<!-- everyday:end -->", llms(d), "- [Method, every metric and limits]");
  console.log(`wrote everyday.json/.md, ${3 * (1 + d.scenarios.length)} pages, sitemap and llms.txt blocks\n${d.summary}`);
}
