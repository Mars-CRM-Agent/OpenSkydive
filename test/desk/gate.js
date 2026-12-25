// The checks a desk test must pass before it may queue for the shared desktop (docs/desk-tests.md). The static part
// runs on this Mac and in CI; the remote part runs on the test PC in session 0, which needs no desktop and no lock.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lintClosure, ocrHas } from "./pslint.js";
import { winPs, psq } from "./remote.js";

export const WIN_FILES = ["win/lib.ps1", "win/ocr.ps1", "win/entry.ps1"];
const here = fileURLToPath(new URL(".", import.meta.url));

/** The files of one run's closure: [{file, text, role}], the suite's script last. */
export function closure(plan, base) {
  const lib = WIN_FILES.map((f) => ({ file: `test/desk/${f}`, text: readFileSync(join(here, f), "utf8"), role: "lib" }));
  return [...lib, { file: plan.script, text: readFileSync(join(base, plan.script), "utf8"), role: "suite" }];
}

/** Static findings: plan errors, lint of the closure, and the saved OCR outputs the plan names. */
export function staticGate(plan, base, planErrors = []) {
  const out = planErrors.map((detail) => ({ rule: "plan", file: plan.suite, line: 0, detail }));
  if (plan.platform !== "win") return [...out, { rule: "plan", file: plan.suite, line: 0, detail: `platform ${plan.platform} has no runner yet` }];
  try { out.push(...lintClosure(closure(plan, base))); } catch (e) { out.push({ rule: "plan", file: plan.script, line: 0, detail: e.message }); }
  for (const fx of plan.fixtures ?? []) {
    if (!fx.ocr) continue;
    const { lines } = JSON.parse(readFileSync(join(base, fx.ocr), "utf8"));
    if (!ocrHas(lines, fx.text)) out.push({ rule: "ocr-fixture", file: fx.ocr, line: 0, detail: `"${fx.text}" is not in the saved OCR output: the preflight would call a visible page hidden` });
  }
  return out;
}

/**
 * The session-0 checks on the test PC, from the copied code folder: every script parses, the plan's saved stills
 * (plan.stills: [{png, text}], paths on the test PC) read with Windows OCR contain their words, and the library's
 * cleanup leaves no child behind and lets the script return. Returns {ok, out}.
 */
export function remoteGate(codeDir, checkFile) {
  const entry = `${codeDir}\\entry.ps1`;
  const r = winPs(`& ${psq(entry)} -Mode check -Batch ${psq(checkFile)}; & ${psq(entry)} -Mode selftest`, { timeout: 150 });
  const ok = r.code === 0 && /desk check: 0 problems/.test(r.out) && /desk selftest ok/.test(r.out);
  return { ok, out: r.out.trim() };
}
