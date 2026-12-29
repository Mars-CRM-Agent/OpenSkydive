#!/usr/bin/env node
// Round 11 of the everyday benchmark: OpenSkydive v0.1.59 recorded with its command bar on screen, Skydive and
// Freefall recorded again or judged again on video (bench/results/everyday-bar.json). Seven tasks get new
// side-by-side videos and GIFs; three keep their older ones, marked as older, while their listed results are the new
// ones (OpenSkydive v0.1.59 did not pass them).
//   node bench/everyday-bar.js [--clips <dir>]
// The base is the round-10 dataset, frozen in bench/results/everyday-r10.json (copied from everyday.json on the first
// run), so running this again gives the same output. --clips <dir> holds <scenario>.mp4 and <scenario>.gif of the new
// videos (compose.js output and its GIF): their content names go to everyday-media.json and readme-gifs.json and
// their last frames become posters. Nothing is uploaded: upload the named files after review, never over an object.
// Writes what bench/site-everyday.js writes (everyday.json/.md, all pages, sitemap and llms.txt blocks) and the
// everyday block of the three READMEs (bench/readme-everyday.js).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { EVERYDAY } from "./site-strings-everyday.js";
import { BAR } from "./site-strings-everyday-bar.js";
import { markdown, overviewPage, scenarioPage } from "./site-everyday-page.js";
import { PAGE, TOOLS, block, confirmMode, llms, median, sitemap } from "./site-everyday.js";
import { LANGS, readmeFile, render, splice } from "./readme-everyday.js";

const ROOT = new URL("../", import.meta.url).pathname, R = `${ROOT}bench/results/`, SITE = `${ROOT}site/`;
const BASE = `${R}everyday-r10.json`, POSTERS = `${SITE}assets/bench/everyday/`;
const GIF_URL = "https://storage.googleapis.com/mars-crm-public-media/openskydive-media/readme-gifs/";
const args = process.argv.slice(2), clips = args.includes("--clips") ? args[args.indexOf("--clips") + 1] : null;
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const write = (f, x) => writeFileSync(f, JSON.stringify(x, null, 1) + "\n");
const sha8 = (f) => createHash("sha1").update(readFileSync(f)).digest("hex").slice(0, 8);
const probe = (f) => Math.round(Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" })) * 10) / 10;
const day = (x) => x.slice(0, 10);
const span = (ds) => { const v = [...new Set(ds.map(day))].sort(); return v.length > 1 ? `${v[0]} – ${v.at(-1)}` : v[0]; };
const OSD_BUILD = (v) => (v.match(/commit (\w+)/)?.[1] ?? v);
// The version OpenSkydive's own label shows in the older videos (round 9 ran commit 352feb01, four commits after v0.1.38).
const OLD_LABEL = (bar) => bar.older_osd_label;

if (!existsSync(BASE)) copyFileSync(`${R}everyday.json`, BASE);
const base = read(BASE), bar = read(`${R}everyday-bar.json`), EN = EVERYDAY.en;
const mediaNames = read(`${R}everyday-media.json`), gifs = read(`${R}readme-gifs.json`);
const isNew = (id) => bar.tasks[id].video === "new";

// New videos: content names, posters and the GIF manifest. Nothing goes to the bucket here.
if (clips) for (const id of base.scenarios.map((s) => s.id).filter(isNew)) {
  const mp4 = `${clips}/${id}.mp4`, gif = `${clips}/${id}.gif`;
  const clip = `${id}-${sha8(mp4)}`, dur = probe(mp4), shown = probe(gif);
  mediaNames[id] = { clip, duration_s: dur };
  for (const old of readdirSync(POSTERS).filter((f) => f.startsWith(`${id}-`) && f !== `${clip}.jpg`)) rmSync(`${POSTERS}${old}`);
  execFileSync("ffmpeg", ["-v", "error", "-sseof", "-0.2", "-i", mp4, "-frames:v", "1", "-update", "1", "-q:v", "4", "-y", `${POSTERS}${clip}.jpg`]);
  const name = `${id}-${sha8(gif)}.gif`;
  gifs[id] = { clip, gif: name, url: `${GIF_URL}${name}`, bytes: statSync(gif).size, width: 720, fps: 10, speed: 1, source_seconds: dur, shown_seconds: shown, plays: "loop", final_hold_seconds: 5 };
}
if (clips) { write(`${R}everyday-media.json`, mediaNames); write(`${R}readme-gifs.json`, gifs); }

// One row per tool and task: the round-11 take, its version and date; for an older video, what that video shows.
const ROUND = { osd: bar.round, skydive: 2, freefall: 5 };
const results = base.scenarios.flatMap((s) => TOOLS.map((tool) => {
  const r = bar.tasks[s.id].results.find((x) => x.tool === tool), old = base.results.find((x) => x.scenario_id === s.id && x.tool === tool);
  const sc = base.scenarios.find((x) => x.id === s.id), clip = isNew(s.id) ? mediaNames[s.id].clip : sc.clip;
  const res = /±(\d+)/.exec(r.time_label)?.[1];
  return { tool, tool_name: EN.tool[tool], version: r.version, model: r.model, input_mode: old.input_mode, scenario_id: s.id, instruction: old.instruction,
    readback_criterion: old.readback_criterion, pass: r.pass, seconds: r.seconds, ms: r.ms, timeout_s: 180, time_label: r.time_label,
    readback_resolution_seconds: res ? Number(res) : null, speech_seconds: r.speech_ms ? Math.round(r.speech_ms / 100) / 10 : null,
    reason: BAR.en.reason(r), reason_i18n: Object.fromEntries(LANGS.map((l) => [l, BAR[l].reason(r)])), readback: r.readback ?? null,
    ...(r.rejudged && { rejudged: r.rejudged }),
    confirmations: confirmMode(r), confirm_policy: r.confirm_policy ?? null, would_confirm: r.would_confirm ?? null,
    would_confirm_count: confirmMode(r) === "off" ? r.would_confirm?.length ?? null : null,
    video_url: `${base.videos.base_url}${clip}.mp4`, page_url: old.page_url, round: ROUND[tool], recorded_at: r.recorded_at,
    ...(!isNew(s.id) && { video_shows: { round: old.round, version: old.version, recorded_at: old.recorded_at, pass: old.pass, time_label: old.time_label } }) };
}));

const tools = TOOLS.map((t) => {
  const rs = results.filter((r) => r.tool === t), was = base.tools.find((x) => x.id === t);
  return { ...was, versions: [...new Set(rs.map((r) => r.version))], models: [...new Set(rs.map((r) => r.model))], round: ROUND[t],
    recorded: [...new Set(rs.map((r) => day(r.recorded_at)))].sort(), passes: rs.filter((r) => r.pass).length, total: rs.length, not_applicable: 0,
    median_pass_seconds: median(rs.filter((r) => r.pass).map((r) => r.seconds)) };
});
const osdRows = results.filter((r) => r.tool === "osd");
const history = [...base.openskydive_history.filter((h) => h.round !== bar.round), { round: bar.round, passes: osdRows.filter((r) => r.pass).length, takes: osdRows.length,
  takes_per_task: 3, versions: tools[0].versions, models: tools[0].models, results: Object.fromEntries(osdRows.map((r) => [r.scenario_id, { pass: r.pass, seconds: r.seconds }])) }];
const older = base.scenarios.filter((s) => !isNew(s.id));
const scenarios = base.scenarios.map((s) => {
  const clip = isNew(s.id) ? mediaNames[s.id].clip : s.clip, dur = isNew(s.id) ? mediaNames[s.id].duration_s : s.duration_seconds;
  const rows = results.filter((r) => r.scenario_id === s.id), osd = rows[0];
  return { ...s, clip, video_url: `${base.videos.base_url}${clip}.mp4`, poster_url: s.poster_url.replace(s.clip, clip), duration_seconds: dur,
    duration: `PT${Math.floor(Math.round(dur) / 60) ? `${Math.floor(Math.round(dur) / 60)}M` : ""}${Math.round(dur) % 60}S`, video: isNew(s.id) ? "new" : "older",
    ...(!isNew(s.id) && { older_video: rows.map((r) => ({ tool: r.tool, osd: r.tool === "osd", build: OSD_BUILD(r.video_shows.version), label: OLD_LABEL(bar), version: r.video_shows.version,
      date: day(r.video_shows.recorded_at), pass: r.video_shows.pass, time_label: r.video_shows.time_label })), newOsd: { version: osd.version, date: day(osd.recorded_at) } }),
    results: rows.map(({ tool, pass, seconds, time_label, reason, version, recorded_at }) => ({ tool, pass, seconds, time_label, reason, version, recorded_at })),
    openskydive_history: history.map((h) => ({ round: h.round, ...(h.results[s.id] ?? { pass: null, seconds: null }) })) };
});

const oldOsd = older.flatMap((s) => base.results.filter((r) => r.scenario_id === s.id && r.tool === "osd"));
const metrics = { ...base.metrics, round: bar.round, osdReps: 3, osdDates: span(osdRows.map((r) => r.recorded_at)),
  baseDates: span(results.filter((r) => r.tool !== "osd").map((r) => r.recorded_at)), osdBuilds: tools[0].versions, osdModels: tools[0].models,
  osdSplit: [{ round: bar.round, ids: base.scenarios.map((s) => s.id) }], ffSplit: [{ round: ROUND.freefall, ids: base.scenarios.map((s) => s.id) }],
  ranked: [...tools].sort((a, b) => b.passes - a.passes).map((t) => ({ name: t.name, passes: t.passes, total: t.total, median: t.median_pass_seconds })), na: [],
  bar: { tools: tools.map((t) => { const was = base.tools.find((x) => x.id === t.id);
    return { id: t.id, name: t.name, version: t.versions[0], date: span(results.filter((r) => r.tool === t.id).map((r) => r.recorded_at)), passes: t.passes, total: t.total,
      oldPasses: was.passes, oldTotal: was.total, oldDates: span(was.recorded) }; }),
  older: older.map((s) => ({ id: s.id, name: s.title })), olderOsd: { build: OSD_BUILD(oldOsd[0].version), label: OLD_LABEL(bar), date: span(oldOsd.map((r) => r.recorded_at)) } } };

// The strings take names in their own language.
const local = (L) => {
  const m = (x) => ({ ...x, bar: { ...x.bar, tools: x.bar.tools.map((t) => ({ ...t, name: L.tool[t.id] })), older: x.bar.older.map((o) => ({ ...o, name: L.scen[o.id][0] })) } });
  const s = (x) => ({ ...x, older_video: x.older_video.map((r) => ({ ...r, name: L.tool[r.tool] })) });
  const B = BAR[L.lang];
  return { ...L, ...B, sentence: (x) => B.sentence(m(x)), description: (x) => B.description(m(x)), l: (x) => B.l(m(x)), olderVideo: (x) => B.olderVideo(s(x)),
    readme: { ...B.readme, ranked: (x) => B.readme.ranked(m(x)), older: (x) => B.readme.older(s(x)) } };
};
const today = new Date().toISOString().slice(0, 10);
const d = { ...base, summary: local(EN).sentence(metrics), date_modified: today, round: bar.round, tools, scenarios, results, openskydive_history: history,
  method: { ...base.method, takes_per_tool_and_task: { osd: 3, skydive: "up to 3, clearest kept", freefall: 1 },
    pass: "independent readback of the app state, and the result visible on the recording exactly as asked; a tool's own answer never counts" },
  videos: { ...base.videos, note: "one real run per tool, side by side, synced at the instruction, not sped up; personal text blurred; three tasks still show an older recording (scenarios[].older_video)" },
  limits: local(EN).l(metrics), metrics };

const json = JSON.stringify(d, null, 1) + "\n";
writeFileSync(`${R}everyday.json`, json);
writeFileSync(`${SITE}benchmarks/everyday.json`, json);
writeFileSync(`${SITE}benchmarks/everyday.md`, markdown(d));
for (const L of Object.values(EVERYDAY).map(local)) {
  writeFileSync(`${SITE}${L.dir}${PAGE}`, overviewPage(L, d, SITE));
  for (const s of d.scenarios) writeFileSync(`${SITE}${L.dir}benchmarks-everyday-${s.id}.html`, scenarioPage(L, d, s, SITE));
}
block(`${SITE}sitemap.xml`, "  <!-- everyday:start (bench/site-everyday.js) -->", "  <!-- everyday:end -->", sitemap(d), "</urlset>");
block(`${SITE}llms.txt`, "<!-- everyday:start (bench/site-everyday.js) -->", "<!-- everyday:end -->", llms(d), "- [Method, every metric and limits]");
for (const lang of LANGS) {
  const f = `${ROOT}${readmeFile(lang)}`;
  writeFileSync(f, splice(readFileSync(f, "utf8"), render(lang, d, gifs, local(EVERYDAY[lang])), "# OpenSkydive\n"));
}
console.log(`round ${bar.round}: ${tools.map((t) => `${t.name} ${t.passes}/${t.total}`).join(", ")}; older videos: ${older.map((s) => s.id).join(", ")}`);
