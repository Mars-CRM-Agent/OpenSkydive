// Lines of a document the run changed that no longer read as before, found by code for the verdict (judge.js rule 13).
// Asked to add 香蕉 on a new line of a script holding "-- 第一行", a run left "-- -- 第一行 ¶ -- 香蕉"; the verdict was
// given both states and still wrote that the first line was unchanged, and the run ended done (scheduling bench
// three-in-one, Mac, 2026-12-30). So for each text value of a BEFORE state, every line it held must still be a line of
// its own in the same element of NOW; one that is not is stated as a fact. Whether the request changed that line is
// the judge's to decide.
const VALUE = /^\s*(?:\d+\s+)?(.*?)\bValue: (.*?)(?:, (?:Secondary Actions|Help): .*)?$/;
const BREAK = /\s*¶\s*/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Kept: a line of its own; where NOW shows no ¶ at all (some apps show a break as a space, rule 11), a part between spaces.
const kept = (line, cur, lines) => lines.has(line) || (!cur.includes("¶") && new RegExp(`(?:^|\\s)${esc(line)}(?:\\s|$)`).test(cur));
const cut = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);

// element label (its role, description and ID) -> value, for the elements of a state that hold text.
function values(state) {
  const out = new Map();
  for (const line of String(state ?? "").split("\n")) {
    const m = VALUE.exec(line);
    if (!m || !m[2].trim() || !/\b(?:text|document|area|field|edit)\b/i.test(m[1])) continue;
    const label = m[1].replace(/[,\s]+$/, "");
    if (!out.has(label)) out.set(label, m[2].trim());
  }
  return out;
}

/** One line per earlier line of a changed text that NOW no longer holds as a line of its own. apps: as judgeMessages. */
export function lineHints(apps) {
  const hints = [];
  for (const { app, before, now, changed } of apps) {
    if (!changed || !before?.state || !now?.state) continue;
    const was = values(before.state), is = values(now.state);
    for (const [label, old] of was) {
      const cur = is.get(label);
      if (cur == null || cur === old) continue;
      const lines = new Set(cur.split(BREAK).map((l) => l.trim()));
      for (const line of old.split(BREAK).map((l) => l.trim()).filter(Boolean)) {
        if (!kept(line, cur, lines)) hints.push(`${app}: the line "${cut(line)}" that BEFORE shows in "${cut(label, 60)}" is no longer a line of its own in NOW, which reads "${cut(cur)}" (¶ is a line break). Unless the request changes that line, the text went to the wrong place (rule 13).`);
      }
    }
  }
  return [...new Set(hints)].slice(0, 5);
}
