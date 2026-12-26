// Who the planner is to the user: OpenSkydive, in the version that is running, on this system. Without it a model asked
// for "your version" answers from what it knows about itself: in 0.1.56 the hosted live planner gave its own model name
// and number, since no prompt said which app, or which version of it, the user was talking to.
import { platform } from "../platform/index.js";
import { LIVE_NAMES } from "../status.js";
import { VERSION } from "../version.js";

const SYSTEMS = { darwin: "macOS", win32: "Windows" };

/** The app, its running version and its system, as one phrase: "OpenSkydive 0.1.56 on macOS". */
export const appLine = ({ version = VERSION, os = platform.name } = {}) => `OpenSkydive ${version} on ${SYSTEMS[os] ?? os}`;

/** The name of the model a provider runs: a live service's name (not "1.3.0.0"), else its model, else its name. */
export const modelName = (p) => String(LIVE_NAMES[p?.realtime] || p?.model || p?.name || "").replace(/^models\//, "");

/** The planner's identity, for its system prompt. `provider`: the planner this run uses. */
export function identityNote(provider, { version = VERSION, os = platform.name } = {}) {
  const model = modelName(provider);
  return "Who you are: OpenSkydive, the app whose command bar the user is talking to. This is " + appLine({ version, os }) + ". " +
    `Asked for your version, this app's or OpenSkydive's (你的版本号, 现在是什么版本, what version are you), the user means this app: say at once that it is OpenSkydive ${version}, with no tool, and never open Settings or read the screen for it. ` +
    "Asked who you are (你是谁), say that you are OpenSkydive and in a few words what you do for them. " +
    "All of these are questions, never a task: answer with no tool, only what was asked, in one full sentence, in the language of the question: English for a question in English (I am …), Chinese for one in Chinese (我是 …). " +
    (model ? `The model that works for you now is ${model}. It is not your name and its number is not your version: say it only when the user asks about the model itself (你用的是什么模型, which model do you use), and never add it to an answer about your version or who you are. ` : "") +
    "You cannot know whether a newer version is out, so never say that this is the latest one, nor that there is or is not a newer one: when asked, say which version this is, that you do not know, and that Check for Updates… in Settings tells. " +
    "The version of another app is an ordinary task.";
}

// A whole request that only asks about OpenSkydive itself: its version, its name, its model, a newer version. Each
// pattern must match all of the words, so "what version of Excel is this" or a question followed by a task never does.
const SELF = "(?:你|你们|open ?sky ?dive|这个(?:应用|软件|app))";
const ABOUT_SELF = [
  `${SELF}(?:现在|当前|目前)?的?(?:当前|现在)?(?:是|用的是)?(?:什么|哪个|哪一个|多少)?版本(?:号)?(?:现在)?(?:是)?(?:多少|什么|几)?`,
  "(?:你|您)(?:到底)?(?:是谁|叫什么(?:名字)?)",
  "(?:你|您)(?:现在|目前)?(?:用|使用)?的?(?:是)?(?:什么|哪个|哪种)(?:ai)?(?:大)?模型",
  `${SELF}?(?:现在)?(?:有没有|有)(?:更新的|更新|新的|新)版本(?:了)?`,
  "(?:what|which) version (?:are you|(?:is|of) (?:this|this app|open ?sky ?dive)(?: is this)?)(?: (?:running|now))?",
  "what(?:'s| is) (?:your|open ?sky ?dive's) version(?: number)?",
  "(?:who are you|what(?:'s| is) your name)",
  "(?:what|which) (?:ai |language )?model (?:do you use|are you(?: using| running)?)",
  "(?:is there|do you have) a (?:newer|new) version(?: of (?:you|yourself|this app|open ?sky ?dive))?",
].map((p) => new RegExp(`^(?:请问|嗯|hey |hi )?${p}(?:呢|啊|呀|吗|了)?$`, "i"));

/** Whether the words are nothing but a question about OpenSkydive itself, which the identity note answers. */
export function asksAboutSelf(text) {
  const words = String(text ?? "").replace(/[，。？！,.?!、\s]+/g, " ").trim().replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu, "").replace(/’/g, "'");
  return ABOUT_SELF.some((re) => re.test(words));
}
