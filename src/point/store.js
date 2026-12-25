// Point shots on disk, one folder per batch (the shots of one request, like a tray of screenshots):
//   <dir>/<batch>/01-shot.png      the display under the pointer, as captured
//   <dir>/<batch>/01-marked.png    the same with the ring, its number and the words said
//   <dir>/<batch>/01-closeup.png   a crop around the ring
//   <dir>/<batch>/notes.md         the request: each mark's number, words and absolute image paths
//   <dir>/<batch>/batch.json       the same as data, plus where it was forwarded
// A batch stays open for new shots until it is forwarded or OPEN_MS passes without a shot.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const OPEN_MS = 10 * 60 * 1000;
const pad = (n, w = 2) => String(n).padStart(w, "0");

export function batchName(at = new Date()) {
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
}

export class PointStore {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    this.open = null; // {name, at}
  }

  // The batch a new shot joins: `name` when given and present, else the open one, else a new one.
  batch(name) {
    if (name && existsSync(join(this.dir, name, "batch.json"))) return this.read(name);
    if (!name && this.open && this.now() - this.open.at < OPEN_MS) {
      const b = this.read(this.open.name);
      if (b && !b.forwarded?.some((f) => f.ok)) return b;
    }
    let base = name || batchName(new Date(this.now())), n = 1, id = base;
    while (existsSync(join(this.dir, id))) id = `${base}-${++n}`;
    mkdirSync(join(this.dir, id), { recursive: true });
    const b = { batch: id, dir: join(this.dir, id), created: new Date(this.now()).toISOString(), marks: [], forwarded: [] };
    this.write(b);
    return { ...b, fresh: true };
  }

  /** Takes back the folder a call just made for a shot that was not taken. */
  drop(b) {
    if (!b.fresh || b.marks.length) return;
    for (const f of ["batch.json", "notes.md"]) rmSync(join(b.dir, f), { force: true });
    try { rmdirSync(b.dir); } catch { /* holds something else: left alone */ }
  }

  // Paths for mark number n of batch b.
  paths(b, n) {
    const p = (k) => join(b.dir, `${pad(n)}-${k}.png`);
    return { shot: p("shot"), marked: p("marked"), closeup: p("closeup") };
  }

  add(b, mark) {
    b.marks.push(mark);
    this.write(b);
    this.open = { name: b.batch, at: this.now() };
    return b;
  }

  close(name) { if (!name || this.open?.name === name) this.open = null; }

  read(name) {
    try {
      const b = JSON.parse(readFileSync(join(this.dir, name, "batch.json"), "utf8"));
      return { ...b, dir: join(this.dir, name) };
    } catch { return null; }
  }

  write(b) {
    mkdirSync(b.dir, { recursive: true });
    const { dir, fresh, ...data } = b;
    writeFileSync(join(dir, "batch.json"), JSON.stringify(data, null, 2));
    writeFileSync(join(dir, "notes.md"), notes(b));
  }

  // Newest batches first.
  list(limit = 20) {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((n) => existsSync(join(this.dir, n, "batch.json")))
      .map((n) => ({ n, t: statSync(join(this.dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .slice(0, limit)
      .map(({ n }) => this.read(n))
      .filter(Boolean);
  }

  latest() { return this.open ? this.read(this.open.name) : this.list(1)[0] ?? null; }
}

// The request as Markdown: words first, then each mark with its absolute image paths, so an agent
// that cannot take images still has the words and can open a picture when the words are not enough.
export function notes(b, { request } = {}) {
  const lines = [`# Point shots ${b.batch}`, ""];
  const said = request ?? b.request ?? b.marks.map((m) => m.said).filter(Boolean).at(-1);
  if (said) lines.push(`Request: ${said}`, "");
  for (const m of b.marks) {
    lines.push(`## ${m.n}. ${m.said ? m.said : "(no words)"}`);
    if (m.note) lines.push(`Note: ${m.note}`);
    const where = [m.app && `over ${m.app}`, m.window && `window "${m.window}"`, `at screen (${m.x}, ${m.y})`].filter(Boolean).join(", ");
    lines.push(`Pointed ${where}; ${m.source === "click" ? "marked by a click" : m.source === "voice" ? "marked by voice" : "marked by an agent"} at ${m.at}.`);
    lines.push(`- marked: ${m.marked}`, ...(m.web ? [`- web page, element boxed: ${m.web.file} (<${m.web.tag}> "${m.web.label}" at ${m.web.url})`] : []), `- close-up: ${m.closeup}`, `- full screen: ${m.shot}`, "");
  }
  if (b.forwarded?.length) {
    lines.push("## Forwarded");
    for (const f of b.forwarded) lines.push(`- ${f.at}: ${f.target}${f.to ? ` ${f.to}` : ""}${f.ok ? "" : ` (failed: ${f.error})`}`);
  }
  return lines.join("\n") + "\n";
}
