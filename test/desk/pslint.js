// Static checks of the PowerShell a desk test runs, on this Mac before the test may queue for a desktop.
// The checks cover one closure: the library, the suite's step script and the entry are dot-sourced into one
// script scope, so a `$b` in one file and a `$B` in another are the same variable.
//   case-clash  two spellings of one variable name (PowerShell ignores case: `$b` is `$B`; the 2026-12-24
//               preflight overwrote its checkout path `$B` with the screen bounds `$b`)
//   exit        an `exit` statement: win-ps --interactive wraps the script in `& { }` and writes its done marker
//               after it, so an exit ends the wrapper first and win-ps waits out its timeout (exit 124)
//   ocr-raw     OCR text matched with includes() without removing whitespace: Windows OCR returns Chinese
//               one character a word, "多 边 形", so includes("多边形") never matches
//   raw-start   Start-Process in a suite script: children must go through Start-DeskProcess, which records them
//               so the cleanup stops exactly the processes this test started
// Each finding: {rule, file, line, detail}.

// PowerShell's automatic and preference variables: never "two spellings" of a test's own name.
const AUTOMATIC = new Set(["_", "psitem", "true", "false", "null", "args", "input", "this", "lastexitcode", "pid",
  "matches", "error", "?", "^", "$", "home", "host", "pwd", "psscriptroot", "pscommandpath", "myinvocation",
  "erroractionpreference", "progresspreference", "verbosepreference", "outputencoding", "psboundparameters",
  "executioncontext", "shellid", "profile", "foreach", "switch", "sender", "eventargs", "event"]);

/** The text with comments and single-quoted strings blanked (same length, newlines kept), so line numbers hold. */
export function codeOnly(text) {
  const out = text.split("");
  const blank = (from, to) => { for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " "; };
  let i = 0;
  while (i < text.length) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === "<#") { const end = text.indexOf("#>", i + 2); const to = end < 0 ? text.length : end + 2; blank(i, to); i = to; continue; }
    if (two === "@'" && /^@'\r?\n/.test(text.slice(i, i + 4))) { const m = /\r?\n'@/.exec(text.slice(i + 2)); const to = m ? i + 2 + m.index + m[0].length : text.length; blank(i, to); i = to; continue; }
    if (two === '@"' && /^@"\r?\n/.test(text.slice(i, i + 4))) { const m = /\r?\n"@/.exec(text.slice(i + 2)); i = m ? i + 2 + m.index + m[0].length : text.length; continue; } // expandable: kept
    if (c === "`") { i += 2; continue; }
    if (c === '"') { let j = i + 1; while (j < text.length && !(text[j] === '"' && text[j + 1] !== '"')) j += text[j] === "`" || text[j] === '"' ? 2 : 1; i = j + 1; continue; } // kept: it expands variables
    if (c === "#" && (i === 0 || /[\s;({]/.test(text[i - 1]))) { const end = text.indexOf("\n", i); const to = end < 0 ? text.length : end; blank(i, to); i = to; continue; }
    if (c === "'") { let j = i + 1; while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1; blank(i, j + 1); i = j + 1; continue; }
    i++;
  }
  return out.join("");
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** Every variable use: {name (as written, scope prefix removed), key (lower case), line}. */
export function variables(text) {
  const code = codeOnly(text);
  const found = [];
  const re = /(?<!`)\$(?:\{([^}]+)\}|((?:script|global|local|private|using):)?([A-Za-z_][A-Za-z0-9_]*))/g;
  for (const m of code.matchAll(re)) {
    const name = m[1] ?? m[3];
    // $env:X, $function:f and ${drive:path} name provider items, not variables of the test.
    const next = code.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (m[1] ? /^[a-z]+:/i.test(name) : !m[2] && next[0] === ":" && next !== "::") continue;
    const key = name.toLowerCase();
    if (AUTOMATIC.has(key)) continue;
    found.push({ name, key, line: lineOf(code, m.index) });
  }
  return found;
}

/** Lint findings for files [{file, text, role}] taken as one closure; role "suite" adds the raw-start rule. */
export function lintClosure(files) {
  const findings = [];
  const spellings = new Map(); // key -> Map(spelling -> first {file, line})
  for (const { file, text, role } of files) {
    for (const v of variables(text)) {
      if (!spellings.has(v.key)) spellings.set(v.key, new Map());
      const s = spellings.get(v.key);
      if (!s.has(v.name)) s.set(v.name, { file, line: v.line });
    }
    const code = codeOnly(text);
    for (const m of code.matchAll(/(^|[\s;{(|&])exit\b(?![-\w:])/gim)) {
      findings.push({ rule: "exit", file, line: lineOf(code, m.index + m[1].length), detail: "exit ends win-ps --interactive's wrapper before its done marker (it then waits out the timeout, 124); end with return or a result line" });
    }
    if (role === "suite") {
      for (const m of code.matchAll(/\bStart-Process\b/gi)) {
        findings.push({ rule: "raw-start", file, line: lineOf(code, m.index), detail: "start children with Start-DeskProcess so the cleanup knows them" });
      }
    }
    findings.push(...ocrRaw(file, text));
  }
  for (const [key, s] of spellings) {
    if (s.size < 2) continue;
    const where = [...s].map(([n, at]) => `$${n} (${at.file}:${at.line})`).join(", ");
    const [, first] = [...s][1];
    findings.push({ rule: "case-clash", file: first.file, line: first.line, detail: `one variable, ${s.size} spellings: ${where}; PowerShell names ignore case (${key})` });
  }
  return findings;
}

/** OCR output matched against a literal with includes() and no whitespace removal in the same file. */
export function ocrRaw(file, text) {
  if (!/ocr/i.test(text)) return [];
  if (/replace\(\s*\/\\s\+?\/g/.test(text) || /-replace\s+['"]\\s\+?['"]/.test(text) || /normaliseOcr|Test-DeskText/.test(text)) return [];
  const out = [];
  for (const m of text.matchAll(/\.includes\(\s*["'`]([^"'`]*[\u3400-\u9fff][^"'`]*)["'`]\s*\)/g)) {
    out.push({ rule: "ocr-raw", file, line: lineOf(text, m.index), detail: `includes("${m[1]}") on OCR text: Windows OCR spaces Chinese letters apart; remove whitespace first (Test-DeskText)` });
  }
  return out;
}

/** Whitespace-free, full-width punctuation folded: how OCR text and the expected words are compared. */
export const normaliseOcr = (s) => String(s).replace(/\s+/g, "").replace(/[，]/g, ",").replace(/[（]/g, "(").replace(/[）]/g, ")").replace(/[：]/g, ":");

/** Whether the expected words appear in OCR lines ([{text}] or strings). */
export function ocrHas(lines, want) {
  const all = normaliseOcr(lines.map((l) => (typeof l === "string" ? l : l.text)).join(""));
  return normaliseOcr(want) !== "" && all.includes(normaliseOcr(want));
}
