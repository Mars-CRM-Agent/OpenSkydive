// Address bars often omit the scheme, www and the final slash. Never match a host in a
// different site's path, query or userinfo. URLSearchParams also handles malformed escapes.
export function address(bar) {
  if (!bar || /^(?!https?:)[a-z][a-z0-9+.-]*:\/\//i.test(bar)) return null;
  try { return new URL(/^https?:\/\//i.test(bar) ? bar : "https://" + bar); } catch { return null; }
}
const domain = (s) => s.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
export function matches(bar, { host, query, url }) {
  const actual = address(bar);
  if (!actual || !host || domain(actual.hostname) !== domain(host)) return false;
  if (query) return actual.searchParams.get("q")?.toLowerCase() === query.toLowerCase();
  const target = address(url);
  if (!target) return true;
  if (target.port !== actual.port) return false;
  const path = (u) => u.pathname.replace(/\/$/, "");
  if (path(target) && path(actual) !== path(target)) return false;
  return [...target.searchParams].every(([k, v]) => actual.searchParams.has(k, v));
}

// A fast redirect may finish before the first read. Only accept a destination
// below the requested host (www is optional), keeping the port, path and query.
// Never guess a shared parent from the last two labels, e.g. co.uk or github.io.
export function redirected(bar, target) {
  const actual = address(bar), want = address(target.url);
  if (!actual || !want || target.query || actual.username || actual.password) return false;
  const root = domain(want.hostname);
  if (!root.includes(".") || !domain(actual.hostname).endsWith("." + root)) return false;
  if (want.protocol === "https:" && actual.protocol !== "https:") return false;
  return matches(bar, { ...target, host: actual.hostname });
}

// For unrelated hosts, require an observed load of the exact URL in a new
// tab and a continuous selection of that tab. Losing track ends the chain.
export function traceRedirect(target, prior) {
  let start;
  return (page, fresh, loadingTarget) => {
    if (!page || target.query || !target.url) { start = null; return false; }
    if (fresh && loadingTarget && page.slot >= (prior?.total ?? 0)) start = page;
    if (!start) return false;
    if (!fresh || start.id !== page.id || start.pid !== page.pid || start.total !== page.total ||
        start.tabCount !== page.tabCount || start.slot !== page.slot) {
      start = null;
      return false;
    }
    const dest = address(page.bar), origin = address(target.url);
    if (!dest || !origin || dest.hostname === origin.hostname || dest.username || dest.password) return false;
    if (origin.protocol === "https:" && dest.protocol !== "https:") return false;
    return true;
  };
}
