#!/usr/bin/env node
import { runCli } from "./cli.js";

const exitCode = await runCli(process.argv);
await Promise.all([
  new Promise<void>((resolve) => process.stdout.write("", () => resolve())),
  new Promise<void>((resolve) => process.stderr.write("", () => resolve())),
]);
process.exit(exitCode);
