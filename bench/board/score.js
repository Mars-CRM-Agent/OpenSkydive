// Scores one screen-board run against its answer key (answers.json): each check is a regular expression run
// on the text written on screen, one normalised line at a time (no spaces, one kind of minus) and on all lines
// joined; the placement count comes from the board's own check ("covers print", "off the picture").
export const normalise = (s) => s.replace(/\s+/g, "").replace(/[−–—]/g, "-").replace(/＝/g, "=").replace(/，/g, ",").replace(/（/g, "(").replace(/）/g, ")");

export function score(key, board, notes = []) {
  const lines = board.texts.flatMap((t) => t.lines).map(normalise);
  const checks = Object.entries(key.checks ?? {}).map(([name, re]) => {
    const r = new RegExp(re, "i");
    return { name, ok: lines.some((l) => r.test(l)) || r.test(lines.join("\n")) };
  });
  const correct = checks.filter((c) => c.ok).length;
  const covered = notes.flatMap((n) => [...n.matchAll(/item \d+ \([^)]*\)[^;.]*(covers print|off the picture)/g)].map((m) => m[0])).length;
  return { correct, total: checks.length, missed: checks.filter((c) => !c.ok).map((c) => c.name), covered, texts: board.texts.length, strokes: board.paths.length };
}
