// The last native helper launch that failed, for /health (src/host.js degradedReasons): set when a
// launch ends without a socket, cleared by the next connection that succeeds after a launch.
import { serviceHost, hostHint } from "../../host.js";

let last = null;

export function noteHelper(err) { last = err ? { error: err.message ?? String(err), at: new Date().toISOString() } : null; }

export function helperStatus() { return last; }

// The cause a failed launch adds: the host app that started this service has quit (#224), or null.
export function launchHint(host = serviceHost.state()) { return hostHint(host); }
