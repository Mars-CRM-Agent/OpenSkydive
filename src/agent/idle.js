// The check of an answer that changed nothing while the user asked for a change (verify.js).
// Asked "打开相册，删除重复的照片", hosted runs answered "已为您检查相册，未发现明显的重复照片" over a
// library that held two identical photos, and once without opening Photos at all (2026-12-21). Before
// this the verdict ran only after a change, so such an answer always stood. Now, in order and once each:
// 1. no app looked at: the run is sent to open and observe the app first (LOOK_FIRST_TASK);
// 2. apps looked at, but only as accessibility text: sent to observe with a screenshot, because the
//    text of a photo grid or a gallery names cells by date, not by what they show (SHOW_FIRST);
// 3. then the answer gets a verdict on what was seen, like an answer after a change (judge.js rule 7).
// Only requests whose words ask to change something are checked, so a run that reads a value keeps
// its one answer.

const CHANGE = /删|清理|清除|去重|移除|去掉|整理|添加|加上|新建|创建|写|修改|改成|设置|设为|替换|重命名|发送|发给|移动|\b(delete|remove|clean|clear|erase|dedupe|de-duplicate|add|create|write|change|set|rename|replace|send|move)\b/i;

export const LOOK_FIRST_TASK = "You have not looked at the app this request is about, so you cannot know whether anything needs doing there. " +
  "Open it if it is not open, observe it with screenshot true, and do the task from what it shows. Never answer from an assumption or from earlier tasks.";

export const SHOW_FIRST = (apps) => `You are answering without having changed anything, but you have not seen ${apps} as a picture: ` +
  "accessibility text does not show what photos, pictures or other content look like. Observe it with screenshot true and compare what you see " +
  "with the request (pictures that look the same are the same picture, whatever their names or dates), then act on what you find, or answer from that screenshot.";

export const asksChange = (said) => CHANGE.test([].concat(said).filter((s) => typeof s === "string").join("\n"));

export class IdleCheck {
  constructor(said = []) {
    this.said = said;
    this.shotAsked = false;
    this.judged = false;
  }

  // v: the Verifier (looked, states, blockAsked); tools: the run's tools; judge: judgeOf(run) or null.
  // Returns {push} to send the run back, {judge: true} to judge the answer, or null to let it stand.
  review(v, tools, judge) {
    if (!asksChange(typeof this.said === "function" ? this.said() : this.said)) return null;
    const canLook = tools.some((t) => t.function?.name === "observe");
    if (!v.looked) {
      if (!canLook || v.blockAsked) return null;
      v.blockAsked = true; // one look-first message a run, whichever check sends it
      return { push: LOOK_FIRST_TASK };
    }
    const seen = [...v.states.values()].filter((s) => s.now);
    if (!seen.length) return null;
    if (canLook && !this.shotAsked && !seen.some((s) => s.now.image)) {
      this.shotAsked = true;
      return { push: SHOW_FIRST(seen.map((s) => `"${s.app}"`).join(", ")) };
    }
    if (this.judged || !judge?.brain) return null;
    this.judged = true;
    return { judge: true };
  }
}
