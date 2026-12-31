// Which models the command bar's Agent menu offers, and whether a model the user picked can still run
// (founder 2026-12-31: "未运行的时候，直接连这个选项都不要给客户。就是他没有配置好 key，或者没有配置好本地模型，
// 这个选项就不要给他，只有配置好了才可以选。"). Settings › Model keeps every entry: that is where a model is set up.
//
// A model is ready when:
//   - hosted (the account's models): it is listed at all; account/index.js lists them only while the account
//     offers them (a plan, or the free credits signed out);
//   - local (a server on this computer): its server accepted the last probe (reach.js). The menu waits for a probe
//     that answered (`menu`); a pick is given up only once a probe or a run found the server not answering;
//   - anything else (an official API, a relay, a live video service on the user's own key): a key is set
//     somewhere (config, environment, saved, the app's, a key command: providers.js keySource).
import { isCloud } from "../account/index.js";
import { keySource } from "../providers.js";
import { isLocal } from "../status.js";

export function ready(p, reach, { menu = false } = {}) {
  if (!p) return false;
  if (isCloud(p.name)) return true;
  if (isLocal(p)) {
    if (!reach) return true;
    reach.refresh?.(p);
    const up = reach.known?.(p);
    return menu ? up === true : up !== false;
  }
  return keySource(p) !== "none";
}
