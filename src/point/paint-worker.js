// paintOver on its own thread (secret-windows.js paintAside): a point shot is the display at its full size, and reading
// and writing a 5K PNG here takes most of a second, which would hold up every other request.
import { parentPort, workerData } from "node:worker_threads";
import { paintOver } from "./secret-windows.js";

const { png, rects, display } = workerData;
const out = paintOver(Buffer.from(png), rects, display, 1);
parentPort.postMessage(out);
