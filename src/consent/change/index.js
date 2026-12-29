// The consent gate's change judge (gate.js change): what was heard, with what OpenSkydive knew when it asked, to the
// accepted judges (judge.js). null when no hosted judge can be used: the gate then leaves only the buttons.
import { changeContext } from "./context.js";
import { changeModels, judgeChange } from "./judge.js";

export function changeJudge(rt, reach, log = () => {}) {
  return (text, c) => {
    const models = changeModels(rt, reach);
    if (models.length < 2) return null;
    const message = changeContext({ said: c.who?.said ?? [], app: c.info?.app, title: c.info?.title, lines: c.info?.lines ?? [], question: c.text }, text);
    return judgeChange(models, message, { log });
  };
}
