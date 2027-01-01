// Browser navigation runs exclusively. A background app launch only needs that app's lane.
import { bindScope } from "../executor/native/bind.js";
import { openKept } from "./kept-apps.js";
import { notOpened, openApp, openWeb } from "./tools.js";

export async function runOpen(run, { open: app, web, front, file, kept }, signal) {
  if (kept) return openKept(run, { open: app, kept }, { signal, openApp });
  const rt = run.rt, x = rt.engine?.x;
  const label = `OpenSkydive ${front ? "activate_app" : "open_app"} ${app}`;
  if (web) {
    const text = await rt.run(() => openWeb(app, web, { x, signal }),
      { reset: false, exclusive: true, label: `${label} ${web.url} (foreground)` });
    return { app, text };
  }
  const opened = await rt.run(() => run.aim ? run.aim.open(app, { front, file, signal }) : openApp(app, { front, file }),
    { reset: false, ...(front ? { exclusive: true } : { app }), label });
  // macOS can open by name after a bundle id failed. Use the name that worked.
  const appName = typeof opened === "string" ? opened : app;
  const as = appName !== app ? `${appName} (no installed app has the id ${app}; call it "${appName}" from now on)` : app;
  const scope = `agent:${run.id}`;
  if (file || front) x?.unbind?.(appName, scope);
  if (file) await new Promise((r) => setTimeout(r, 300));
  const read = await bindScope.run(scope, async () => x?.ax?.(appName)).catch((e) => ({ missing: notOpened(appName, e) }));
  if (read?.missing) return { text: read.missing };
  const text = file ? `ok: opened ${file} in ${as} (in the background)` :
    front ? `ok: ${as} is now the front app` : `ok: ${as} is running in the background`;
  return { ...(typeof read === "string" && read && { app: appName, state: read }), text };
}
