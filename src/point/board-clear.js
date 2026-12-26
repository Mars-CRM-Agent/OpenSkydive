// "擦掉" / "清除标注" / "clear": the screen board is wiped with no model turn. Called first by switchRun
// (agent/switch.js), like the model switches, so it works whichever planner decides and even with no model.
// The apps drop every drawing of the board on the mark event {clear: true} (PointMarks.swift, BoardOverlay.cs).
import { randomUUID } from "node:crypto";
import { isClear } from "./board-words.js";
import { forgetLook } from "./look.js";

export const CLEAR_EVENT = { type: "mark", clear: true, shape: "board" };

/** A finished run that wiped the board, or null when the words are not a clear request. */
export function clearRun(runs, instruction) {
  if (!isClear(instruction)) return null;
  const id = randomUUID(), zh = /[\u3400-\u9fff]/.test(instruction);
  const text = zh ? "已擦掉屏幕上的书写。" : "Cleared the writing on the screen.";
  const run = { id, instruction, threadId: runs.threads.current?.id ?? null, said: [instruction], switched: true, steer() {}, stop() {}, release() {} };
  run.result = { ok: true, text, state: "done", turns: 0, tool_calls: 0, ms: 0 };
  run.closed = Promise.resolve(run.result);
  runs.runs.set(id, run);
  forgetLook();
  setTimeout(() => {
    const emit = (ev) => runs.publish({ ...ev, run_id: id, t: Date.now() });
    emit(CLEAR_EVENT);
    emit({ type: "final", ok: true, text, turns: 0, tool_calls: 0, ms: 0, thread_id: run.threadId });
    emit({ type: "status", state: "done" });
  }, 0);
  return run;
}
