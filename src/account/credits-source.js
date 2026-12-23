// Which ledger a paired app's runs are billed to (founder 2026-12-23: the two credit systems will merge, on a plan the
// Mars side writes; until it is confirmed nothing changes). One setting, `account.creditsSource` in the config or
// OPENSKYDIVE_CREDITS_SOURCE: "openskydive" (the default and the only ledger implemented: OpenSkydive's own plan
// credits) or "mars" (reserved; answered as not available until the merge is decided).
export const CREDIT_SOURCES = ["openskydive", "mars"];
export const DEFAULT_CREDIT_SOURCE = "openskydive";

export function creditsSource(cfg = {}, env = process.env) {
  const v = env.OPENSKYDIVE_CREDITS_SOURCE || cfg.account?.creditsSource || DEFAULT_CREDIT_SOURCE;
  return CREDIT_SOURCES.includes(v) ? v : DEFAULT_CREDIT_SOURCE;
}

/** {configured, active}: "mars" is accepted as a setting but billing stays on OpenSkydive until the merge exists. */
export function creditsView(cfg, env) {
  const configured = creditsSource(cfg, env);
  return { configured, active: DEFAULT_CREDIT_SOURCE };
}
