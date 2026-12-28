// HTML and Markdown of the everyday-tasks benchmark (bench/site-everyday.js). Every page borrows the head,
// nav and footer of its language's benchmarks.html and rewrites the title, description, canonical, hreflang,
// JSON-LD and <main>. All numbers come from the dataset; text from bench/site-strings-everyday*.js.
import { readFileSync } from "node:fs";
import { ORIGIN, PAGE, REPO, TOOLS, named, page } from "./site-everyday.js";
import { METHOD } from "./site-strings-everyday-method.js";
import { costMarkdown, costSection } from "./site-everyday-cost.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const code = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const H2 = (id, t) => `      <h2 style="margin-top: 56px" id="${id}">${esc(t)}</h2>`;
const num = (L, x) => (x == null ? "–" : L.lang === "en" ? `${x.toFixed(1)} s` : `${x.toFixed(1)} 秒`);
// The time as the videos' scoreboard shows it ("13 s ±5" when the passing readback was slow), in the page's unit.
const tl = (L, r) => (r?.not_applicable ? `<span style="color: var(--muted)">(${L.naRecorded} ${recorded(L, r)} ${tl0(L, r)})</span>` : tl0(L, r)) + meta(L, r);
// The take's version and date under its result (bench/everyday-bar.js strings), and the note on an older video.
const meta = (L, r) => (L.cellMeta && r?.recorded_at ? `<br><span class="note" style="white-space: nowrap">${esc(L.cellMeta(r))}</span>` : "");
const olderNote = (L, s) => (s.older_video && L.olderVideo ? `\n          <p class="note" style="color: var(--warn, #b45309)">${esc(L.olderVideo(s))}</p>` : "");
const tl0 = (L, r) => (r?.time_label ? (L.lang === "en" ? r.time_label : r.time_label.replace(/ s\b/g, " 秒")) : num(L, r?.seconds));
const recorded = (L, r) => (r.pass ? L.pass : L.fail);
const verdict = (L, r) => (r.not_applicable ? `<b style="white-space: nowrap" title="${esc(r.not_applicable.reason_i18n?.[L.lang] ?? r.not_applicable.reason)}">– ${L.na}</b>` : r.pass ? `<b style="white-space: nowrap">✓ ${L.pass}</b>` : `<span style="color: var(--muted); white-space: nowrap">✗ ${L.fail}</span>`);
const href = (L, id) => `/${L.dir}benchmarks-everyday-${id}.html`;
const reason = (L, r) => [r.not_applicable?.reason_i18n?.[L.lang], r.reason_i18n?.[L.lang] ?? `${L.readbackSaw} ${r.readback ?? ""}`, r.takes_in_round?.length > 1 ? L.reps(r.takes_in_round) : null].filter(Boolean).join(" ");
const table = (head, rows, min = 0) => `      <div style="overflow-x: auto"><table class="chart-table"${min ? ` style="min-width: ${min}px"` : ""}><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
${rows.map((r) => `          <tr>${r.join("")}</tr>`).join("\n")}
      </tbody></table></div>`;
// The metrics the page text takes, with the tools named and ranked (most passes, then fastest median) in L's language.
const L_ = (L, d) => ({ ...named(d.metrics, L), ranked: [...d.tools].sort((a, b) => b.passes - a.passes || (a.median_pass_seconds ?? 1e9) - (b.median_pass_seconds ?? 1e9))
  .map((t) => ({ name: L.tool[t.id], passes: t.passes, total: t.total, median: t.median_pass_seconds })) });

function dataLinks(L) {
  return `<a href="/benchmarks/everyday.json">everyday.json</a> · <a href="/benchmarks/everyday.md">everyday.md</a> · <a href="${REPO}/tree/main/bench/compare-video">bench/compare-video</a>`;
}

function demoBlock(L, d, s, i) {
  const rows = TOOLS.map((t) => d.results.find((r) => r.scenario_id === s.id && r.tool === t)).filter(Boolean);
  const item = (r) => {
    const conf = r.confirmations ? `<span class="bench-meta">${esc(L.confirmations)} ${esc(r.confirmations === "off" ? L.confirm.off(r.would_confirm_count) : L.confirm[r.confirmations])}</span>` : "";
    return `            <li><span class="bench-tool">${esc(L.tool[r.tool])}</span><span class="bench-score">${verdict(L, r)} ${tl(L, r)}</span>${conf}</li>`;
  };
  return `        <article class="bench-demo" id="task-${s.id}">
          <div class="bench-demo-head">
            <h3><a href="${href(L, s.id)}">${i + 1}. ${esc(L.scen[s.id][0])}</a></h3>
            <a class="bench-demo-link" href="${href(L, s.id)}">${esc(L.detailsLink)}</a>
          </div>
          <p class="bench-inst"><code>${esc(s.instruction)}</code></p>
          <ul class="bench-results">
${rows.map(item).join("\n")}
          </ul>${olderNote(L, s)}
          <figure class="bench-video">
            <video class="scene-video" src="${esc(s.video_url)}" poster="${esc(s.poster_url.replace(ORIGIN, ""))}" controls muted playsinline preload="none"></video>
          </figure>
        </article>`;
}

function overview(L, d) {
  const m = L_(L, d), M = METHOD[L.lang], cell = (r) => `<td style="white-space: nowrap">${verdict(L, r)} ${tl(L, r)}</td>`;
  const byTool = (s, t) => d.results.find((r) => r.scenario_id === s.id && r.tool === t);
  const rounds = d.openskydive_history;
  return `  <main id="top">
    <section class="wrap">
      <p class="eyebrow">${esc(L.eyebrow)}</p>
      <h1>${esc(L.title)}</h1>
      <p class="lede">${esc(L.lede)}</p>
${H2("summary", L.summary)}
      <p id="result-summary">${esc(L.sentence(m))}</p>
      <p class="note">${esc(L.source)} ${dataLinks(L)}</p>
${H2("headline", L.headline)}
${table([L.thTool, L.thPasses, L.thMedian, L.thVersion, L.thModel, L.thInput, L.thDates], d.tools.map((t) => [`<th>${esc(L.tool[t.id])}</th>`, `<td>${t.passes}/${t.total}</td>`, `<td>${num(L, t.median_pass_seconds)}</td>`, `<td>${esc(t.versions.join(", "))}</td>`, `<td>${esc(t.models.join(", "))}</td>`, `<td>${esc(L.input[t.id])}</td>`, `<td>${esc(t.recorded.join(", "))}</td>`]), 860)}
${H2("matrix", L.matrix)}
      <p class="chart-sub">${esc(L.matrixSub)}</p>
${table([L.thTask, ...TOOLS.map((t) => L.tool[t])], d.scenarios.map((s) => [`<th><a href="${href(L, s.id)}">${esc(L.scen[s.id][0])}</a>${s.older_video && L.olderTag ? `<br><span class="note">⚠️ ${esc(L.olderTag)}</span>` : ""}</th>`, ...TOOLS.map((t) => cell(byTool(s, t)))]), 640)}
      <p class="note">${esc(L.slowNotice)}</p>
${costSection(L, d)}${d.cost ? "\n" : ""}${H2("videos", L.demos)}
      <p class="chart-sub">${esc(L.demosSub)}</p>
      <div class="bench-demos">
${d.scenarios.map((s, i) => demoBlock(L, d, s, i)).join("\n")}
      </div>
${H2("method", L.method)}
      <ul>
${L.m.map((x) => `        <li>${esc(x)}</li>`).join("\n")}
      </ul>
${H2("conditions", M.conditions)}
${table([M.condRows.machine, M.condRows.macos], [[`<td style="text-align: left">${esc(`${d.environment.chip}, ${d.environment.memory_gb} GB`)}</td>`, `<td>${esc(`${d.environment.macos} (${d.environment.macos_build})`)}</td>`]])}
      <ul>
${["region", "clean", "timeout", "readback", "time"].map((k) => `        <li><b>${esc(M.condRows[k])}</b>: ${esc(M.condValues[k])}</li>`).join("\n")}
      </ul>
${H2("retakes", M.retest)}
      <ol>
${M.rules.map((x) => `        <li>${esc(x)}</li>`).join("\n")}
      </ol>
      <h3 id="discarded">${esc(M.discarded)}</h3>
      <p class="note">${esc(M.discardedSub)}</p>
${table([L.thTool, M.thWhy, M.thCount, M.recorded], d.discarded_takes_by_reason.map((x) => [`<th>${esc(L.tool[x.tool])}</th>`, `<td>${esc(M.why[x.reason] ?? x.reason)}</td>`, `<td>${x.takes}</td>`, `<td>${x.recorded}</td>`]))}
${H2("history", L.history)}
      <p>${esc(L.historySub)}</p>
${table([L.thTask, ...rounds.map((h) => `${L.thRound} ${h.round}`)], [...d.scenarios.map((s) => [`<th><a href="${href(L, s.id)}">${esc(L.scen[s.id][0])}</a></th>`, ...rounds.map((h) => (h.results[s.id] ? cell(h.results[s.id]) : "<td>–</td>"))]),
    [`<th>${esc(L.thPassesRound)}</th>`, ...rounds.map((h) => `<td><b>${h.passes}/${h.takes}</b></td>`)],
    [`<th>${esc(L.thBuilds)}</th>`, ...rounds.map((h) => `<td>${esc(h.versions.join(", "))}</td>`)],
    [`<th>${esc(L.thModels)}</th>`, ...rounds.map((h) => `<td>${esc(h.models.join(", "))}</td>`)]], 640)}
${H2("limits", L.limits)}
      <ul>
${L.l(m).map((x) => `        <li>${esc(x)}</li>`).join("\n")}
      </ul>
${H2("reproduce", M.reproduce)}
      <p>${esc(M.r1)}</p>
      <pre><code>${esc([`git clone ${REPO} && cd OpenSkydive && npm install`, d.reproduce.take].join("\n"))}</code></pre>
      <p>${esc(M.r2)}</p>
      <pre><code>${esc([d.reproduce.summary, d.reproduce.site].join("\n"))}</code></pre>
${H2("data", L.data)}
      <p>${esc(L.dataText)} <a href="/benchmarks/everyday.json">/benchmarks/everyday.json</a> · <a href="/benchmarks/everyday.md">/benchmarks/everyday.md</a> · <a href="${REPO}/blob/main/bench/results/everyday.json">bench/results/everyday.json</a></p>
      <p><a href="/${L.dir}benchmarks.html">${esc(L.main)}</a></p>
    </section>
  </main>`;
}

function scenario(L, d, s) {
  const rows = TOOLS.map((t) => d.results.find((r) => r.scenario_id === s.id && r.tool === t)).filter(Boolean);
  const line = L.taskLine(rows.map((r) => ({ name: L.tool[r.tool], pass: r.pass, seconds: r.seconds, na: !!r.not_applicable })));
  const i = d.scenarios.indexOf(s), prev = d.scenarios[(i + d.scenarios.length - 1) % d.scenarios.length], next = d.scenarios[(i + 1) % d.scenarios.length];
  const how = (r) => esc(L.input[r.tool]) + (r.speech_seconds ? ` (${esc(L.spoken(num(L, r.speech_seconds)))})` : "")
    + (r.confirmations ? `<br><span class="note">${esc(L.confirmations)} ${esc(r.confirmations === "off" ? L.confirm.off(r.would_confirm_count) : L.confirm[r.confirmations])}</span>` : "");
  return `  <main id="top">
    <section class="wrap">
      <p class="eyebrow"><a href="/${L.dir}${PAGE}">${esc(L.eyebrow)}</a></p>
      <h1>${esc(L.scen[s.id][0])}</h1>
      <p class="lede" id="result-summary">${esc(line)}</p>
${H2("instruction", L.instruction)}
      <p><code>${esc(s.instruction)}</code></p>
${H2("readback", L.readback)}
      <p>${code(L.scen[s.id][1])}</p>
${H2("results", L.results)}
${table([L.thTool, L.thResult, L.thTime, L.thRoundCol, L.thVersion, L.thModel, L.thInput, L.thReason], rows.map((r) => [`<th>${esc(L.tool[r.tool])}</th>`, `<td>${verdict(L, r)}</td>`, `<td style="white-space: nowrap">${tl(L, r)}</td>`, `<td>${r.round}</td>`, `<td>${esc(r.version)}</td>`, `<td>${esc(r.model)}</td>`, `<td style="text-align: left">${how(r)}</td>`, `<td style="text-align: left">${esc(reason(L, r))}</td>`]), 900)}
${H2("video", L.videos)}${olderNote(L, s)}
      <figure style="margin: 24px 0">
        <video src="${esc(s.video_url)}" poster="${esc(s.poster_url.replace(ORIGIN, ""))}" controls muted playsinline preload="none" style="display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; border-radius: 12px; border: 1px solid var(--line)"></video>
        <figcaption class="note">${esc(L.videoNote(""))}<a href="${esc(s.video_url)}">${esc(s.video_url.split("/").pop())}</a></figcaption>
      </figure>
${H2("history", L.osdHistory)}
${table([L.thRound, L.thResult, L.thTime], d.openskydive_history.map((h) => [`<th>${L.thRound} ${h.round}</th>`, `<td>${h.results[s.id] ? verdict(L, h.results[s.id]) : "–"}</td>`, `<td>${num(L, h.results[s.id]?.seconds)}</td>`]))}
      <p style="margin-top: 40px"><a href="${href(L, prev.id)}">← ${esc(L.prev)}: ${esc(L.scen[prev.id][0])}</a> · <a href="${href(L, next.id)}">${esc(L.next)}: ${esc(L.scen[next.id][0])} →</a></p>
      <p><a href="/${L.dir}${PAGE}">${esc(L.back)}</a> · ${dataLinks(L)}</p>
    </section>
  </main>`;
}

function videoLd(L, d, s) {
  const rows = TOOLS.map((t) => d.results.find((r) => r.scenario_id === s.id && r.tool === t)).filter(Boolean);
  const line = L.taskLine(rows.map((r) => ({ name: L.tool[r.tool], pass: r.pass, seconds: r.seconds, label: tl0(L, r), na: !!r.not_applicable })));
  const obj = { "@context": "https://schema.org", "@type": "VideoObject", name: `${L.scen[s.id][0]} · OpenSkydive / Skydive / Freefall`,
    description: `${L.taskDesc(L.scen[s.id][0], s.instruction, line)} ${L.videoNote(s.video_url)}`,
    contentUrl: s.video_url, thumbnailUrl: s.poster_url, uploadDate: d.date_modified, inLanguage: L.lang };
  if (s.duration) obj.duration = s.duration;
  return obj;
}

function jsonld(L, d, s) {
  const url = page(L.dir, s?.id);
  const ds = { "@context": "https://schema.org", "@type": "Dataset", name: s ? `${d.name} · ${s.id}` : d.name,
    description: s ? L.taskDesc(L.scen[s.id][0], s.instruction, L.taskLine(s.results.map((r) => ({ name: L.tool[r.tool], pass: r.pass, seconds: r.seconds, label: tl0(L, r), na: !!r.not_applicable })))) : L.sentence(L_(L, d)),
    url, inLanguage: L.lang, license: "https://opensource.org/licenses/MIT", dateModified: d.date_modified, isAccessibleForFree: true,
    measurementTechnique: "Independent readback of app state after each recorded take (accessibility, files, AppleScript); one take per tool and task (OpenSkydive's newest round: the median of several takes), 180 s cap",
    variableMeasured: ["pass (independent readback)", "seconds from the end of the instruction to the first passing readback"],
    distribution: [{ "@type": "DataDownload", encodingFormat: "application/json", contentUrl: d.json }, { "@type": "DataDownload", encodingFormat: "text/markdown", contentUrl: d.markdown }],
    creator: { "@type": "Organization", name: "OpenSkydive", url: REPO } };
  const out = [ds, ...(s ? [videoLd(L, d, s)] : d.scenarios.map((sc) => videoLd(L, d, sc)))];
  return out.map((x) => `  <script type="application/ld+json">${JSON.stringify(x).replace(/</g, "\\u003c")}</script>`).join("\n");
}

function wrap(L, d, s, site, main) {
  const src = readFileSync(`${site}${L.dir}benchmarks.html`, "utf8");
  const head = src.slice(0, src.indexOf("  <main"));
  const rawTail = src.slice(src.indexOf("</main>") + "</main>".length);
  const tail = s ? rawTail : rawTail.replace("</body>", `  <script src="${L.dir ? "/" : ""}showcase.js"></script>\n</body>`);
  const self = (dir) => page(dir, s?.id), file = s ? `benchmarks-everyday-${s.id}.html` : PAGE;
  const title = s ? L.taskTitle(L.scen[s.id][0]) : L.navTitle;
  const desc = s ? L.taskDesc(L.scen[s.id][0], s.instruction, L.taskLine(s.results.map((r) => ({ name: L.tool[r.tool], pass: r.pass, seconds: r.seconds, na: !!r.not_applicable })))) : L.description(L_(L, d));
  const h = head
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${self(L.dir)}">`)
    .replace(/(hreflang="en" href=")[^"]*/, `$1${self("")}`).replace(/(hreflang="zh-CN" href=")[^"]*/, `$1${self("zh-CN/")}`)
    .replace(/(hreflang="zh-TW" href=")[^"]*/, `$1${self("zh-TW/")}`).replace(/(hreflang="x-default" href=")[^"]*/, `$1${self("")}`)
    .replace(/  <script type="application\/ld\+json">.*<\/script>/, () => jsonld(L, d, s))
    .replace(/href="\/benchmarks\.html" hreflang/, `href="/${file}" hreflang`)
    .replace(/href="\/zh-CN\/benchmarks\.html" hreflang/, `href="/zh-CN/${file}" hreflang`)
    .replace(/href="\/zh-TW\/benchmarks\.html" hreflang/, `href="/zh-TW/${file}" hreflang`);
  return h + main + tail;
}

export const overviewPage = (L, d, site) => wrap(L, d, null, site, overview(L, d));
export const scenarioPage = (L, d, s, site) => wrap(L, d, s, site, scenario(L, d, s));

export function markdown(d) {
  const name = (t) => d.tools.find((x) => x.id === t).name;
  const out = [`# ${d.name}`, "", d.summary, "", `Page: ${d.page} · JSON: ${d.json} · updated ${d.date_modified}`, "",
    "| Tool | Passed | Median time of passes | Versions | Models | Input | Recorded |", "|---|---|---|---|---|---|---|",
    ...d.tools.map((t) => `| ${t.name} | ${t.passes}/${t.total}${t.not_applicable ? ` (+${t.not_applicable} N/A)` : ""} | ${t.median_pass_seconds ?? "–"} s | ${t.versions.join(", ")} | ${t.models.join(", ")} | ${t.input} | ${t.recorded.join(", ")} |`), "",
    `| Task | ${TOOLS.map(name).join(" | ")} |`, "|---|---|---|---|",
    ...d.scenarios.map((s) => `| [${s.title}](${s.page_url}) | ${TOOLS.map((t) => { const r = s.results.find((x) => x.tool === t); return `${r.not_applicable ? `N/A (recorded ${r.pass ? "PASS" : "FAIL"} ${r.time_label})` : `${r.pass ? "PASS" : "FAIL"} ${r.time_label}`}`; }).join(" | ")} |`), ""];
  for (const s of d.scenarios) {
    out.push(`## ${s.title} (\`${s.id}\`)`, "", `- Instruction: "${s.instruction}"`, `- Readback: ${s.readback_criterion}`, `- Video: ${s.video_url}`, `- Page: ${s.page_url}`);
    if (s.older_video) out.push(`- Older video: ${s.older_video.map((r) => `${r.tool} ${r.version} ${r.date} ${r.pass ? "PASS" : "FAIL"} ${r.time_label}`).join(", ")}; OpenSkydive ${s.newOsd.version} on ${s.newOsd.date} did not pass (being fixed)`);
    for (const r of d.results.filter((x) => x.scenario_id === s.id))
      out.push(`- ${r.tool_name} (round ${r.round}, ${r.version}, ${r.model}, ${r.input_mode}${r.speech_seconds ? `, spoken ${r.speech_seconds} s` : ""}${r.confirmations ? `, confirmations ${r.confirmations}${r.would_confirm_count != null ? ` (${r.would_confirm_count} would-confirm steps)` : ""}` : ""}): ${r.not_applicable ? "N/A; recorded " : ""}${r.pass ? "PASS" : "FAIL"} ${r.time_label}, recorded ${r.recorded_at}. ${r.not_applicable ? `${r.not_applicable.reason} ` : ""}${r.reason}`);
    out.push(`- OpenSkydive by round: ${s.openskydive_history.map((h) => `R${h.round} ${h.pass ? "PASS" : "FAIL"} ${h.seconds} s`).join(", ")}`, "");
  }
  out.push(...costMarkdown(d), "## Method", "", ...d.method.notes.map((x) => `- ${x}`), "", "## Limits", "", ...d.limits.map((x) => `- ${x}`), "");
  return out.join("\n");
}
