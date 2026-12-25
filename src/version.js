// The version of the service that is running: the package's own, read once at start. A release's version commit
// (package.json only) therefore reaches /health, MCP and the planner, and an update replaced on disk does not change
// what this process says it is until it restarts.
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
