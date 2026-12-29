#!/usr/bin/env node
// Prints fixtures/sales.html to fixtures/sales.pdf with headless Google Chrome (a throwaway profile,
// so no personal browser data is touched). Usage: node bench/compare-video/scenarios/fixtures/make-pdf.js
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME_PATH || join(homedir(), ".local/bin/mars-headless-chrome");
const profile = mkdtempSync(join(tmpdir(), "osd-pdf-"));
try {
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run",
    `--user-data-dir=${profile}`, "--no-pdf-header-footer", `--print-to-pdf=${join(here, "sales.pdf")}`, `file://${join(here, "sales.html")}`], { stdio: "inherit", timeout: 60000 });
} finally { rmSync(profile, { recursive: true, force: true }); }
console.log(join(here, "sales.pdf"));
