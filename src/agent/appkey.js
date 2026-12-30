// One key per app for the code that keeps something per app (claims.js, verify.js); no imports, so any module can use it.
// One app goes by several names: its own ("TextEdit"), a Mac bundle id ("com.apple.TextEdit"), a path, a Windows image
// ("WINWORD.EXE") or a longer name ("Microsoft Word"). Each must give the same claim, or two tasks work in one app side
// by side: with "TextEdit" and "com.apple.TextEdit" two runs typed into each other's documents and undid each other's
// lines, then both reported done (scheduling bench three-in-one, Mac, 2026-12-30).
const ALIAS = { winword: "word", powerpnt: "powerpoint", calc: "calculator", calculatorapp: "calculator", mspaint: "paint",
  文本编辑: "textedit", 計算機: "calculator", 计算器: "calculator", 记事本: "notepad", 画图: "paint" };
export function appKey(app) {
  let s = String(app ?? "").trim().toLowerCase().split(/[\\/]/).filter(Boolean).pop() ?? "";
  s = s.replace(/\.(?:app|exe)$/, "");
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(s)) s = s.split(".").pop(); // a bundle id: its last part
  s = s.replace(/^microsoft\s+/, "");
  return ALIAS[s] ?? s;
}
