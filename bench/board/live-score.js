#!/usr/bin/env node
// Scores live screen-board runs (docs/screen-board.md): each run folder holds the service's /events stream
// (events.txt); the session's dump folder (OPENSKYDIVE_BOARD_DUMP) holds each board with its placement checks.
// Per run: answers against answers.json, print covered, items moved off print, model turns, time from the
// request to the finished drawing (the board event plus its reveal, 70 ms an item), time to the answer, and
// credits from the run's token use at the hosted price (bench/cost/prices.js, checked against server receipts).
//   node bench/board/live-score.js <out dir> [platform label]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { score } from "./score.js";
import { runOf } from "./run-of.js";
import { hostedCredits } from "../cost/prices.js";

const [dir, label = ""] = process.argv.slice(2);
const answers = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8"));
const upstream = { flare: "gemini-4-hydrogen", blaze: "gemini-4-neon" };
const dumps = existsSync(join(dir, "dump")) ? readdirSync(join(dir, "dump")).filter((f) => f.endsWith("-board.json"))
  .map((f) => JSON.parse(readFileSync(join(dir, "dump", f), "utf8"))) : [];

const rows = [];
for (const id of readdirSync(dir).filter((d) => existsSync(join(dir, d, "events.txt"))).sort()) {
  const launch = Number(readFileSync(join(dir, id, "launch.ms"), "utf8").replace(/^\uFEFF/, "").trim());
  const taken = runOf(readFileSync(join(dir, id, "events.txt"), "utf8"), launch);
  if (!taken) { rows.push({ platform: label, id, ok: false, note: "no answer" }); continue; }
  const { final, events: mine } = taken;
  const start = mine.find((e) => e.t)?.t; // the request reaching the service (the app takes a moment to start first)
  const marks = mine.filter((e) => e.type === "mark" && e.board);
  const last = marks.findLastIndex((m) => m.clear);
  const shown = last > 0 ? marks.slice(last) : marks;
  const board = { paths: shown.flatMap((m) => m.board.paths), texts: shown.flatMap((m) => m.board.texts) };
  const page = id.replace(/^((blaze|r|w|dark|final|[mv][0-9]+[a-z]?)-)+/, "").replace(/-\d+$/, "");
  const model = /(^|-)blaze-/.test(id) ? "blaze" : "flare";
  const key = answers[page];
  // A circled choice label answers its question as well as a written letter does (whether the circle is on the label
  // is the placement audit's call, audit.js).
  const circled = mine.filter((e) => e.type === "tool" && e.name === "mark_screen" && e.state === "started").flatMap((e) => e.args?.items ?? [])
    .filter((i) => i?.type === "circle" && /^[(（]?[A-H][.．、)）]?$/.test(String(i.text ?? "").trim())).map((i) => String(i.text).trim().replace(/[^A-H]/g, ""));
  const checks = key && !id.startsWith("plain") ? score(key, { ...board, texts: [...board.texts, ...(circled.length ? [{ lines: circled }] : [])] }) : null;
  const ids = new Set(shown.map((m) => m.board.id));
  const own = dumps.filter((d) => ids.has(d.board?.id));
  const notes = own.flatMap((d) => d.notes ?? []);
  const covered = notes.filter((n) => /covers print|off the picture/.test(n)).length;
  const moved = own.reduce((n, d) => n + (d.moved?.length ?? 0), 0);
  const lastMark = shown.at(-1);
  const items = lastMark ? Math.max(0, ...lastMark.board.paths.map((p) => p.item), ...lastMark.board.texts.map((t) => t.item)) + 1 : 0;
  const u = final.usage;
  const credits = u ? hostedCredits(upstream[model], { input: u.input, cached: u.cached, output: (u.output ?? 0) + (u.reasoning ?? 0) }) : null;
  rows.push({
    platform: label, id, model, ok: final.ok, answers: checks ? `${checks.correct}/${checks.total}` : "-", missed: checks?.missed.join(", ") ?? "",
    covered, moved, fix_calls: Math.max(0, marks.length - 1), drew: marks.length > 0, looked: mine.some((e) => e.message === "looking at the screen"),
    draw_s: lastMark && start ? +(((lastMark.t + items * 70) - start) / 1000).toFixed(1) : null,
    answer_s: start ? +((final.t - start) / 1000).toFixed(1) : null, turns: final.turns, credits: credits === null ? null : +credits.toFixed(2),
    reply: String(final.text).slice(0, 80),
  });
}
console.log(JSON.stringify(rows));
