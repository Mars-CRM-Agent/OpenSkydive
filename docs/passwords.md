# Passwords

Founder decision 2026-12-22: the AI never types a password.

| Step | What happens |
|---|---|
| Typed text would go into a password field | Refused before anything is typed (`src/secrets/field.js`). The field is known from the native helper's `typetarget` reply (`secure`: macOS `AXSecureTextField`, Windows UIA `IsPassword`), or, for a Chromium page with a DevTools port, from `document.activeElement` (`type=password`). |
| The planner is told why | Use `fill_password` when the user saved the password; otherwise tell the user to save it first. It never asks for the password. |
| `fill_password {site, account?}` | `src/secrets/store.js` reads that one item: macOS, the login Keychain (an internet password for the site's host, else a generic password whose service is the host) through `security`, which raises the Keychain's own access prompt; Windows, a generic credential whose target is the host, after a Yes in a confirmation dialog. The password is typed only when the keyboard focus is on a password field of that app, checked both before reading it and after the prompt (Windows raises the window first); otherwise it is dropped untyped and the planner is told to click the field first. It goes nowhere else: not to the model, not into logs, step events (`••••`) or run traces. |

Saving a password, as the planner tells the user:

- macOS: Keychain Access › File › New Password Item; name = the site's address (e.g. `github.com`), account = the user name.
- Windows: Control Panel › Credential Manager › Windows Credentials › Add a generic credential; internet or network address = the site's address.

Limits: on Windows a background window holds no keyboard focus, so a password field in a window that is not in front is
recognised only in a Chromium page with a DevTools port. Safari and Firefox pages are recognised through the
accessibility tree only.
