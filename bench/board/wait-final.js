#!/usr/bin/env node
// Waits for the answer of the run a scripted take started (run-of.js): node wait-final.js <events file> <launch ms> [seconds]
import { existsSync, readFileSync } from "node:fs";
import { runOf } from "./run-of.js";
const [file, launch, secs = "120"] = process.argv.slice(2);
const until = Date.now() + Number(secs) * 1000;
while (Date.now() < until) {
  if (existsSync(file) && runOf(readFileSync(file, "utf8"), Number(launch))) process.exit(0);
  await new Promise((r) => setTimeout(r, 300));
}
process.exit(1);
