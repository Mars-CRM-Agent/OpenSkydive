#!/usr/bin/env node
// Checks the everyday-tasks benchmark as an agent without JavaScript reads it: fetches everyday.json, the overview and
// every task page in every language as plain text, and confirms each number in the JSON is on the pages, the JSON-LD
// points at the JSON, the video and poster answer, and no private path, address or internal host is published.
//   node bench/site-everyday-check.js [origin]        # default https://openskydive.bot; e.g. http://localhost:3000
const origin = (process.argv[2] ?? "https://openskydive.bot").replace(/\/$/, "");
const DIRS = ["", "zh-CN/", "zh-TW/"];
// Local words (an account name, internal hosts, vendor model ids) come from COMPARE_PRIVATE_EXTRA, kept out of the
// repository like privacy.js's.
const PRIVATE = new RegExp([String.raw`/Users/|/Volumes/|@(?!context|type|graph)[a-z0-9-]+\.[a-z]{2,}|\b(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+`,
  process.env.COMPARE_PRIVATE_EXTRA].filter(Boolean).join("|"), "i");
const fails = [];
const check = (ok, what) => { if (!ok) fails.push(what); };
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ");
// The page shows "13 s ±5" in English and "13 秒 ±5" in Chinese.
const unit = (dir, label) => (dir ? label.replace(/ s\b/g, " 秒") : label);

async function get(path, head = false) {
  const res = await fetch(`${origin}${path}`, { method: head ? "HEAD" : "GET", redirect: "follow", headers: { "user-agent": "openskydive-site-check" } });
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: head ? "" : await res.text() };
}

const j = await get("/benchmarks/everyday.json");
check(j.status === 200, `everyday.json: HTTP ${j.status}`);
const d = JSON.parse(j.body);
check(!PRIVATE.test(j.body), `everyday.json: private text ${j.body.match(PRIVATE)?.[0]}`);
const md = await get("/benchmarks/everyday.md");
check(md.status === 200 && md.body.includes(d.summary), "everyday.md: missing or summary differs");
let pages = 0;
for (const dir of DIRS) {
  const o = await get(`/${dir}benchmarks-everyday.html`);
  pages++;
  check(o.status === 200, `${dir}overview: HTTP ${o.status}`);
  const t = text(o.body);
  check(o.body.includes('"@type":"Dataset"') && o.body.includes(d.json), `${dir}overview: Dataset JSON-LD without the JSON`);
  check(!PRIVATE.test(o.body), `${dir}overview: private text ${o.body.match(PRIVATE)?.[0]}`);
  if (!dir) check(t.includes(d.summary), "overview: summary sentence differs from the JSON");
  for (const tool of d.tools) check(t.includes(`${tool.passes}/${tool.total}`), `${dir}overview: ${tool.id} ${tool.passes}/${tool.total} missing`);
  for (const r of d.results) check(t.includes(unit(dir, r.time_label)), `${dir}overview: ${r.scenario_id}/${r.tool} ${r.time_label} missing`);
  const videoHead = new Map();
  for (const s of d.scenarios) {
    const block = o.body.match(new RegExp(`<article[^>]*id="task-${s.id}"[\\s\\S]*?</article>`))?.[0] ?? "";
    const vm = block.match(/<video[^>]*\bsrc="([^"]+)"[^>]*>/);
    check(!!vm, `${dir}overview: task-${s.id} missing inline <video>`);
    if (vm) {
      check(vm[1] === s.video_url, `${dir}overview: task-${s.id} <video> src differs from JSON`);
      if (!videoHead.has(vm[1])) videoHead.set(vm[1], await fetch(vm[1], { method: "HEAD" }).then((x) => ({ status: x.status, type: x.headers.get("content-type") }), () => null));
      const vr = videoHead.get(vm[1]);
      check(vr?.status === 200 && /video\/mp4/.test(vr.type ?? ""), `${dir}overview: task-${s.id} video ${vm[1]} HTTP ${vr?.status} ${vr?.type}`);
    }
    check(o.body.includes('"@type":"VideoObject"') && o.body.includes(`"contentUrl":"${s.video_url}"`), `${dir}overview: VideoObject JSON-LD missing for ${s.id}`);
    const p = await get(`/${dir}benchmarks-everyday-${s.id}.html`);
    pages++;
    const pt = text(p.body), rows = d.results.filter((r) => r.scenario_id === s.id);
    check(p.status === 200, `${dir}${s.id}: HTTP ${p.status}`);
    check(pt.includes(s.instruction), `${dir}${s.id}: instruction missing`);
    check(p.body.includes('"@type":"Dataset"') && p.body.includes('"@type":"VideoObject"') && p.body.includes(s.video_url) && p.body.includes('"duration":"PT'), `${dir}${s.id}: JSON-LD incomplete`);
    check(!PRIVATE.test(p.body), `${dir}${s.id}: private text ${p.body.match(PRIVATE)?.[0]}`);
    for (const r of rows) {
      check(pt.includes(unit(dir, r.time_label)), `${dir}${s.id}: ${r.tool} time ${r.time_label} missing`);
      check(pt.includes(r.version) && pt.includes(r.model), `${dir}${s.id}: ${r.tool} version or model missing`);
    }
    if (!dir) {
      const vr = videoHead.get(s.video_url) ?? await fetch(s.video_url, { method: "HEAD" }).then((x) => ({ status: x.status, type: x.headers.get("content-type") }), () => null);
      check(vr?.status === 200 && /video\/mp4/.test(vr.type ?? ""), `${s.id}: video ${s.video_url} HTTP ${vr?.status} ${vr?.type}`);
      const pr = await get(new URL(s.poster_url).pathname, true);
      check(pr.status === 200, `${s.id}: poster HTTP ${pr.status}`);
    }
  }
}
// OpenSkydive's hosted models go by their Mars names only; the vendor model behind them is never published.
for (const r of d.results.filter((x) => x.tool === "osd")) check(/^Mars-\d+(\.\d+)? [A-Z][a-z]+( \([a-z]+\))?$/.test(r.model), `json: OpenSkydive model "${r.model}" is not a Mars name`);
for (const t of d.tools) {
  // A take marked Not applicable stays published but leaves its tool's score.
  const rs = d.results.filter((r) => r.tool === t.id && !r.not_applicable);
  check(rs.filter((r) => r.pass).length === t.passes && rs.length === t.total, `json: ${t.id} passes do not add up`);
}
console.log(`${origin}: ${pages} pages, ${d.results.length} takes, ${d.scenarios.length} videos checked`);
if (fails.length) { console.log(`FAIL (${fails.length})\n- ${fails.join("\n- ")}`); process.exit(1); }
console.log("PASS: every number in everyday.json is on the pages; JSON-LD, videos and posters answer; nothing private");
