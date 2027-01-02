// The user corrects the last pick ("不对，是佐卡"): what the assistant remembers of it (memory.js) changes.
import { findApp, norm, sameApp } from "./resolve.js";
import { soundsLike } from "./phonetic.js";

/** The user corrects the last pick with `name`: the app picked then is not what those words mean. */
export function rejectLast(memory, last, name, list, os) {
  const again = findApp(name, list, { os, memory });
  // The same app named in full ("不对，是抖音全屏"): the app was right, something else was not.
  if (again.app && sameApp(again.app, last.app) && norm(name) !== norm(last.said) && ["id", "name", "alias"].includes(again.how)) return false;
  // "打开塔夫洛", "不对，是佐卡": another app was wanted, and 塔夫洛 still means what it did.
  if (norm(name) === norm(last.said) || soundsLike(name, last.said) >= 0.55) memory.reject(last.said, last.app);
  memory.reject(name, last.app);
  return true;
}
