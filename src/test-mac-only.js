// First import of a live script that opens windows or makes sound and does not queue itself: on a Mac whose tests go
// to a test Mac (test-mac.js) it stops before anything opens, unless it runs inside `openskydive queue`.
import { basename } from "node:path";
import { HELD_ENV } from "./live-queue.js";
import { testMacRoute } from "./test-mac.js";

const script = process.argv[1] ?? "";
if (!process.env[HELD_ENV] && !process.env.NODE_TEST_CONTEXT && !process.env.OSD_REAL_APP_LOG && testMacRoute(basename(script))) {
  console.error(`refused: ${basename(script)} opens windows or makes sound, and this Mac's tests run on a test Mac. Run it as\n` +
    "  openskydive queue [--app <bundle id>] [--need <tag>] [--send <file it needs>] -- node <this script> …\n" +
    "To run it here anyway, set OPENSKYDIVE_QUEUE_LOCAL to the reason.");
  process.exit(3);
}
