// Password fields and saved passwords (field.js, store.js), for the engine.
import { readSaved } from "./store.js";
export { checkSecureTyping, PasswordFieldError, secureTarget } from "./field.js";
export { readSaved, hostOf } from "./store.js";

// Types the password saved for site into app's focused field; answers without it.
export async function fillPassword(x, app, { site, account } = {}, read = readSaved) {
  const pw = await read({ site, account });
  await x.type(app, pw);
  return `filled the password saved for ${site}${account ? ` (${account})` : ""}; it is not shown`;
}
