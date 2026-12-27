// Password fields (founder 2026-12-22): the AI never types a password. Before every typed text the service asks where
// it would go; a password field (macOS AXSecureTextField, Windows UIA IsPassword, a web page's input[type=password])
// refuses the text and tells the planner to use fill_password, which reads the password the user saved in the macOS
// Keychain or the Windows Credential Manager (store.js) and types it without it ever reaching the model, the logs or
// the run trace. Executors without typeTarget (the chatgpt backend, test fakes) and pages without a DevTools port skip
// the check.
import { knownHighRisk } from "../executor/highrisk.js";
import { browserOf } from "../executor/browsers.js";
import { openPage } from "../web-core/web-cdp.js";

const ACTIVE_IS_PASSWORD = () => {
  let field = document.activeElement;
  while (field) {
    if (field.type === "password" || /(?:^|\s)(?:current|new)-password(?:\s|$)/i.test(field.autocomplete)) return true;
    field = field.shadowRoot?.activeElement || field.contentDocument?.activeElement;
  }
  return false;
};

// True when the next typed text in `app` would go into a password field.
export async function secureTarget(x, app, { open = openPage } = {}) {
  if (typeof x?.typeTarget === "function") {
    try { if ((await x.typeTarget(app))?.secure === true) return true; } catch { /* no answer: look in the page */ }
  }
  const b = browserOf(knownHighRisk(app));
  if (!b || b.id === "safari" || b.id === "firefox") return false;
  const page = await open(b.id).catch(() => null);
  if (!page) return false;
  try { return (await page.call(ACTIVE_IS_PASSWORD)) === true; } catch { return false; } finally { page.close(); }
}

export class PasswordFieldError extends Error {
  constructor(app) {
    super(`password field: the keyboard focus in ${app} is on a password field, and OpenSkydive never types a password itself, so nothing was typed. ` +
      "If the user saved this password in the Keychain (Windows: Credential Manager) under the site's address, call fill_password with that site " +
      "(and the account when the user has several). Otherwise tell the user to save it there first: on macOS, Keychain Access › File › New Password Item, " +
      "with the site's address as the name; on Windows, Credential Manager › Windows Credentials › Add a generic credential, with the site's address as the " +
      "address. Never ask the user to tell you the password.");
    this.code = "password_field";
  }
}

// Throws PasswordFieldError when typed text would go into a password field.
export async function checkSecureTyping(x, app, opts) {
  if (await secureTarget(x, app, opts)) throw new PasswordFieldError(app);
}

// The keyboard focus in `app` is really on a password field, for fill_password: only the helper's answer counts
// (macOS: focus_secure, the app's AX focus, not the field the last click hit, which a Tab moves away from; Windows:
// secure, the UIA focus). A page's active element is not enough here (it may be another tab), so an executor without
// typeTarget never fills a password.
export async function focusOnPassword(x, app) {
  if (typeof x?.typeTarget !== "function") return false;
  try {
    const t = await x.typeTarget(app);
    return typeof t?.focus_secure === "boolean" ? t.focus_secure : t?.secure === true;
  } catch { return false; }
}
