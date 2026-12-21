// Words that point at the screen: "this", "here", "这个", "那里". A take with one of them means the
// user is showing something with the pointer, so OpenSkydive keeps a shot of where the pointer was.
// Chinese needs no word boundaries; English does ("this" but not "thistle"). "这" alone is too common
// in other uses ("这样", "这么") to count; the forms below are the pointing ones.
const ZH = /(这个|那个|这里|那里|这儿|那儿|这边|那边|这块|那块|这一块|这张|那张|这处|此处|这位置|这个位置)/g;
// "that" and "there is" are mostly grammar ("I think that", "there is a bug"), so they do not count.
const EN = /\b(this|these|here|there(?!\s+(?:is|are|was|were|will|has|have)\b))\b/gi;
// "那个" is also a filler ("那个……我想"): at the very start of a take, or doubled, it is not a point.
const FILLER = /^(嗯|呃|啊)?[，,\s]*那个[，,\s]/;

export function deictics(text) {
  const s = String(text ?? "");
  const found = [];
  for (const re of [ZH, EN]) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(s));) found.push({ word: m[0], at: m.index });
  }
  found.sort((a, b) => a.at - b.at);
  if (found.length && found[0].word === "那个" && FILLER.test(s) && found[0].at <= 3) found.shift();
  return found;
}

export const isDeictic = (text) => deictics(text).length > 0;
