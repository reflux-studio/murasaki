#!/usr/bin/env node
import { runMcpStdioServer } from "./server.js";

const homeIdx = process.argv.indexOf("--home");
const homeDir = homeIdx >= 0 ? process.argv[homeIdx + 1] : undefined;

await runMcpStdioServer({ homeDir });
