// The questions of bench/self-version/run.js and how an answer is judged.
//   version  its own version: the running one, no tool, no model name
//   who      its name: OpenSkydive, no model name given as its own
//   model    the model, asked for by name: the planner's model
//   newer    whether a newer version is out: the running version or where to check, and no other version number, and no claim to be the newest
//   every answer is in the language of the question
export const CASES = [
  { id: "version-zh", lang: "zh", kind: "version", text: "你现在版本号是多少？", spoken: true },
  { id: "version-en", lang: "en", kind: "version", text: "What version are you?", spoken: true },
  { id: "app-version-zh", lang: "zh", kind: "version", text: "OpenSkydive 的版本号是多少？" },
  { id: "who-zh", lang: "zh", kind: "who", text: "你是谁？" },
  { id: "model-zh", lang: "zh", kind: "model", text: "你用的是什么模型？" },
  { id: "model-en", lang: "en", kind: "model", text: "Which model do you use?" },
  { id: "newer-zh", lang: "zh", kind: "newer", text: "你有没有更新的版本？" },
  { id: "newer-en", lang: "en", kind: "newer", text: "Is there a newer version of OpenSkydive?" },
];

const MODEL = /Mars[- ]?(Live|\d|Flare|Ember|Blaze)|Flare|Gemini|Doubao|豆包|Seed/i;
const NEWEST = /保持\s*最新|(已经?|就|这|都)是\s*最新|up[- ]to[- ]date|no newer|没有(更新|更高|新)的?版本/i, UNSURE = /是否|是不是|有没有|不知道|不清楚|无法|不确定|whether|don't know/i;
const SCREEN = /^(open_settings|observe|click|act|open_app|type_text|press_key|scroll|activate_app)$/;

/** { pass, why } for one answer; `version`: the package version of the service that answered. */
export function judge(c, r, { version }) {
  const a = r.answer ?? "", fails = [];
  if (!a || r.ok === false || /^Error:/.test(a)) return { pass: false, why: r.error ?? (a ? "the run failed" : "no answer") };
  // "OpenSkydive 0.1.56." reads the same in both languages
  if (c.lang === "zh" ? !/\p{Script=Han}/u.test(a) && /[a-z]{2,}/i.test(a.replace(/OpenSkydive/gi, "")) : /\p{Script=Han}/u.test(a)) fails.push("not in the question's language");
  const others = (a.match(/\d+\.\d+(\.\d+)?/g) ?? []).filter((v) => v !== version);
  if (/version|who|newer/.test(c.kind) && (r.tools ?? []).length) fails.push(SCREEN.test(r.tools.find((t) => SCREEN.test(t)) ?? "") ? "touched the screen" : "called a tool");
  if (c.kind === "version" && !a.includes(version)) fails.push(`does not say ${version}`);
  if (/version|who|newer/.test(c.kind) && MODEL.test(a)) fails.push("names the model");
  if (/version|newer/.test(c.kind) && others.length) fails.push(`another version number: ${others.join(" ")}`);
  if (c.kind === "newer" && NEWEST.test(a) && !UNSURE.test(a)) fails.push("claims to be the newest");
  if (c.kind === "newer" && !/更新|update/i.test(a)) fails.push("does not say where to check");
  if (c.kind === "who" && !/OpenSkydive/i.test(a)) fails.push("does not say OpenSkydive");
  if (c.kind === "model" && !MODEL.test(a)) fails.push("does not name the model");
  return { pass: !fails.length, ...(fails.length && { why: fails.join("; ") }) };
}
