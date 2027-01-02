// The time before the first whole app list (apps/inventory.js) is in. On Windows that read takes seconds after the
// service starts, and a request sent at once was told that Calculator is not installed. Until the list is whole, a
// name it lacks proves nothing: an exact name is taken from the list kept on disk, any other waits for the read.
import { findApp } from "../apps/resolve.js";

const COLD_MS = 20_000; // more than the first read takes, also when no list is on disk yet
const EXACT = new Set(["id", "name", "alias", "heard before"]); // how resolve.js found it: no app still unread fits better

/** Waits for the first whole list; a read that failed is tried once more. */
export async function wholeList(aim, within) {
  const t0 = Date.now();
  for (let n = 0; n < 2 && aim.cold && Date.now() - t0 < COLD_MS; n++) aim.list = (await within(aim.apps.list(), COLD_MS - (Date.now() - t0))) ?? aim.apps.known ?? aim.list;
  aim.log(`aim: waited ${Date.now() - t0} ms for app list (${aim.list.length} apps, ready=${!aim.cold})`);
}

/** findApp, but "not here" is said of a whole list only: {unread: true} when it could not be read. */
export async function findListed(aim, name) {
  const look = () => findApp(name, aim.list, { os: aim.os, memory: aim.memory });
  let f = look();
  if (!f.browser && aim.cold && !(f.app && EXACT.has(f.how))) { await aim.whole(); f = look(); }
  return f.none && aim.cold ? { unread: true } : f;
}

/** What the planner is told about a name that could not be looked up. */
export const unreadLine = (name) => `[The apps on this computer could not all be read yet, so whether "${name}" is installed is not known: never say it is not. Try open_app with that name]`;
