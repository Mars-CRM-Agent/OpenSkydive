// Names a client reports that do not identify the app a user connected.
// "openskydive" is our own server name; "executor-mcp" is the tool executor bundled in WorkBuddy.
const GENERIC_NAME = /^(openskydive|executor-mcp)$/i;
// Apps known by their User-Agent: one name for every version, so Connected Agents shows one row.
const APP_UA = [[/^WorkBuddy\//i, "WorkBuddy"]];

export const isGenericName = (name) => GENERIC_NAME.test(String(name ?? "").trim());

export function appFromUa(req) {
  const ua = String(req.headers?.["user-agent"] ?? "").trim();
  return APP_UA.find(([re]) => re.test(ua))?.[1] ?? null;
}
