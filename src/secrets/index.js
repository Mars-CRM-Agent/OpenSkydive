// Password fields and saved passwords (field.js, store.js), for the engine.
import { readSaved, hostOf } from "./store.js";
import { focusOnPassword } from "./field.js";
export { checkSecureTyping, PasswordFieldError, secureTarget, focusOnPassword } from "./field.js";
export { readSaved, hostOf } from "./store.js";

export class NotPasswordFieldError extends Error {
  constructor(app) {
    super(`not a password field: the keyboard focus in ${app} is not on a password field (or OpenSkydive cannot tell), so the saved ` +
      "password was not typed anywhere. Click the password field first, then call fill_password again.");
    this.code = "not_password_field";
  }
}

// The focus in app is on a password field, after bringing its window forward where the executor can (Windows: a
// background window holds no keyboard focus).
async function focusedPassword(x, app, secure) {
  if (await secure(x, app)) return true;
  if (typeof x.raise !== "function") return false;
  await x.raise(app).catch(() => {});
  return secure(x, app);
}

// Types the password saved for site into app's focused password field; answers without it. The password is typed only
// when the focus is on a password field both before reading it and after (the Keychain prompt or the Credential Manager
// dialog can move the focus); otherwise it is dropped and the planner is told to click the field first.
export async function fillPassword(x, app, { site, account } = {}, read = readSaved, secure = focusOnPassword) {
  if (!hostOf(site ?? "")) throw new Error("fill_password needs site: the address the password is saved under");
  if (!(await focusedPassword(x, app, secure))) throw new NotPasswordFieldError(app);
  let pw = await read({ site, account });
  try {
    if (!(await focusedPassword(x, app, secure))) throw new NotPasswordFieldError(app);
    await x.type(app, pw);
  } finally { pw = null; }
  return `filled the password saved for ${site}${account ? ` (${account})` : ""}; it is not shown`;
}
