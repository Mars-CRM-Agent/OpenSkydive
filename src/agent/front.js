// "Open X" and nothing else: X is shown when the run ends (#59).
// open_app launches in the background and never moves the user's focus, which is right when the run
// goes on to work in the app. But when the user's words asked to open an app and the run changed
// nothing in any app, a background launch leaves the user looking at nothing while the answer says
// the app is open (on Windows the app starts behind the front window). So such a run brings the last
// app it opened to the front before it answers, as activate_app does: a window raise where the
// executor has one (Windows), else the platform's foreground open (macOS `open`).
import { openApp } from "./tools.js";

const OPEN = /打开|开启|启动|打開|開啟|啟動|\b(open|launch|start)\b/i;
export const asksOpen = (said = []) => said.some((s) => typeof s === "string" && OPEN.test(s));
// A web search or a website asked for: the page the run opened in a browser is what the user wants to see.
const SEARCH = /搜索|搜一下|查一下|搜尋|访问|訪問|\b(search|look up|go to)\b/i;
const asksWeb = (said = []) => asksOpen(said) || said.some((s) => typeof s === "string" && SEARCH.test(s));

// The app to show at the end of a run, or null. verifier: the run's Verifier (verify.js).
// A browser opened with url or search (weblink.js) counts as opened even though the run acted there.
export function toShow(said, verifier) {
  const app = verifier?.launched;
  if (app && verifier.web?.has(app.toLowerCase())) return asksWeb(said) ? app : null;
  return app && !verifier.acted && asksOpen(said) ? app : null;
}

// Bring that app up (one foreground action for the host, like activate_app). Never throws: the
// answer stands even when the raise fails. Returns the app shown, or null.
// A task an outside app handed over (tasks.js) stays in the background: only the user may ask for the front.
export async function showOpened(run) {
  const app = run.external ? null : toShow(run.said, run.verifier);
  if (!app) return null;
  const x = run.rt.engine?.x;
  try {
    await run.rt.run(async () => {
      let raised = false;
      if (x?.raise) { try { raised = await x.raise(app); } catch (e) { run.rt.log?.(`open_app: raise ${app}: ${e.message}`); } }
      if (!raised) await openApp(app, { front: true });
    }, { reset: false, exclusive: true, label: `OpenSkydive show ${app} (foreground)` });
    return app;
  } catch (e) {
    run.rt.log?.(`open_app: show ${app}: ${e.message}`);
    return null;
  }
}
