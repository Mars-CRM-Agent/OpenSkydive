// Deleting from the app (docs/account.md "Deleting your data or your account"). Two levels:
//   deleteData(account)          the account's OpenSkydive data, at once (DELETE /api/openskydive/data)
//   requestCode(account)         the code that confirms deleting the whole account, to its email or phone
//   deleteAccount(account, code) the whole account: deleted after a 7-day cooling period; signing in again cancels
// Either one signs every device out on the server. Only a success signs this device out here; a refusal (a wrong
// code, no network) keeps the sign-in so the user can try again, unlike logout(), which forgets the token anyway.

const signedIn = (account) => {
  const token = account.token;
  if (!token) throw Object.assign(new Error("Sign in first."), { status: 401, code: "signed_out" });
  return token;
};

// What the server deleted, then this device signed out with its synced skills and memory notes cleared.
export async function deleteData(account, cloud) {
  const r = await account.api.call("DELETE", "/api/openskydive/data", { token: signedIn(account) });
  finish(account, cloud, "OpenSkydive data deleted");
  return { deleted: "data", rows: r.deleted ?? {}, status: account.status() };
}

// {channel: "email"|"phone", target, expires_in_seconds} or {channel: "none"} (no code needed).
export async function requestCode(account) {
  return account.api.call("POST", "/api/openskydive/account/deletion/code", { token: signedIn(account), body: {} });
}

export async function deleteAccount(account, cloud, code) {
  const body = typeof code === "string" && code.trim() ? { code: code.trim() } : {};
  const r = await account.api.call("POST", "/api/openskydive/account/deletion", { token: signedIn(account), body });
  finish(account, cloud, "account deletion requested");
  return { deleted: "account", purge_after: r.deletion?.purge_after ?? null, status: account.status() };
}

function finish(account, cloud, why) {
  if (cloud) { cloud.notes = []; cloud.clearSkills(); }
  account.forget(why); // the server already revoked the token; nothing to send
}
