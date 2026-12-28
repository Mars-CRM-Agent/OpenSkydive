#!/usr/bin/env node
// Builds the README contributors wall from docs/contributors/contributors.json.
//   node scripts/contributors.js          rewrite the wall in the three READMEs (offline)
//   node scripts/contributors.js --fetch  also download each avatar into a round SVG
//   node scripts/contributors.js --check  exit 1 if READMEs, avatars and data are out of step
// Each avatar is a small SVG with the GitHub avatar embedded as a data URI and clipped to a circle:
// GitHub READMEs allow no CSS, and an SVG shown as an image loads no external pictures.
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = "docs/contributors/contributors.json";
export const AVATARS = "docs/contributors/avatars";
export const READMES = ["README.md", "README.zh-CN.md", "README.zh-TW.md"];
export const PER_ROW = 12;
const SIZE = 64;
const TYPES = new Set(["code", "docs", "bug report", "tests", "design", "translation"]);
const START = "<!-- contributors:start -->";
const END = "<!-- contributors:end -->";
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const EVIDENCE = /^https:\/\/github\.com\/Mars-CRM-Agent\/OpenSkydive\/(?:issues|pull|commit|commits)\//;

export function loadData(dir = root) {
  return JSON.parse(readFileSync(join(dir, DATA), "utf8"));
}

// Returns a list of problems with the data file; empty when it is valid.
export function validate(data) {
  const errors = [];
  const seen = new Set();
  for (const c of data.contributors ?? []) {
    const who = c.login ?? "(no login)";
    if (!LOGIN.test(c.login ?? "")) errors.push(`${who}: not a GitHub login`);
    if (seen.has(c.login?.toLowerCase())) errors.push(`${who}: listed twice`);
    seen.add(c.login?.toLowerCase());
    if (!c.types?.length || c.types.some((t) => !TYPES.has(t))) errors.push(`${who}: types must be from ${[...TYPES].join(", ")}`);
    if (!c.evidence?.length || c.evidence.some((u) => !EVIDENCE.test(u))) errors.push(`${who}: evidence must link this repository's issues, pull requests or commits`);
    if (/\[bot\]$|^(?:dependabot|github-actions|renovate)$/i.test(c.login ?? "")) errors.push(`${who}: bot accounts are not listed`);
  }
  return errors;
}

export function renderWall(data) {
  const cells = data.contributors.map(({ login }) =>
    `<a href="https://github.com/${login}" title="${login}"><img src="${AVATARS}/${login}.svg" width="${SIZE}" height="${SIZE}" alt="${login}"></a>`);
  const rows = [];
  for (let i = 0; i < cells.length; i += PER_ROW) rows.push(cells.slice(i, i + PER_ROW).join("\n"));
  return `${START}\n<p>\n${rows.join("\n<br>\n")}\n</p>\n${END}`;
}

export function replaceWall(md, wall) {
  const a = md.indexOf(START);
  const b = md.indexOf(END);
  if (a < 0 || b < a) throw new Error("contributors markers not found");
  return md.slice(0, a) + wall + md.slice(b + END.length);
}

export function avatarSvg(login, mime, bytes) {
  const r = SIZE / 2;
  const uri = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" role="img" aria-label="${login}">
<title>${login}</title>
<clipPath id="c"><circle cx="${r}" cy="${r}" r="${r - 1}"/></clipPath>
<image width="${SIZE}" height="${SIZE}" clip-path="url(#c)" href="${uri}" xlink:href="${uri}"/>
<circle cx="${r}" cy="${r}" r="${r - 1.5}" fill="none" stroke="#8c959f" stroke-opacity="0.55" stroke-width="1.5"/>
</svg>
`;
}

// Returns a list of ways the READMEs and avatars differ from the data file; empty when in step.
export function check(dir = root) {
  const data = loadData(dir);
  const problems = validate(data);
  const wall = renderWall(data);
  for (const f of READMES) {
    // A Windows checkout may turn LF into CRLF; the wall is compared line by line, not byte by byte.
    const md = readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n");
    try {
      if (replaceWall(md, wall) !== md) problems.push(`${f}: wall differs from ${DATA}; run node scripts/contributors.js`);
    } catch (e) {
      problems.push(`${f}: ${e.message}`);
    }
  }
  const logins = new Set(data.contributors.map((c) => c.login));
  for (const login of logins) if (!existsSync(join(dir, AVATARS, `${login}.svg`))) problems.push(`${login}: avatar missing; run with --fetch`);
  for (const f of readdirSync(join(dir, AVATARS))) if (!logins.has(f.replace(/\.svg$/, ""))) problems.push(`${AVATARS}/${f}: not in ${DATA}`);
  return problems;
}

async function fetchAvatar(login) {
  const res = await fetch(`https://github.com/${login}.png?size=${SIZE * 2}`, { redirect: "follow" });
  if (!res.ok) throw new Error(`${login}: avatar HTTP ${res.status}`);
  const mime = (res.headers.get("content-type") ?? "image/png").split(";")[0];
  if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) throw new Error(`${login}: unexpected ${mime}`);
  return avatarSvg(login, mime, new Uint8Array(await res.arrayBuffer()));
}

async function main(args) {
  if (args.includes("--check")) {
    const problems = check();
    for (const p of problems) console.error(p);
    process.exit(problems.length ? 1 : 0);
  }
  const data = loadData();
  const errors = validate(data);
  if (errors.length) throw new Error(errors.join("\n"));
  const logins = new Set(data.contributors.map((c) => c.login));
  if (args.includes("--fetch")) {
    for (const login of logins) writeFileSync(join(root, AVATARS, `${login}.svg`), await fetchAvatar(login));
  }
  for (const f of readdirSync(join(root, AVATARS))) {
    if (!logins.has(f.replace(/\.svg$/, ""))) unlinkSync(join(root, AVATARS, f));
  }
  const wall = renderWall(data);
  for (const f of READMES) writeFileSync(join(root, f), replaceWall(readFileSync(join(root, f), "utf8"), wall));
  console.log(`wall: ${logins.size} contributors`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
