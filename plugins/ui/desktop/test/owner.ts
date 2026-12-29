import { Worker } from "node:worker_threads";

// Playwright makes Electron its own group leader and vitest SIGKILLs a worker 500 ms after SIGTERM, so only a thread inside Electron ends it; Windows has no negative pids.
const ownerVariable = "PICO_TEST_OWNER";

export const ownedBy = (pid: number) => ({ [ownerVariable]: String(pid) });

const watcherSource = `
const owner = Number(process.env.${ownerVariable});
if (owner > 0 && process.platform !== "win32")
  setInterval(() => { if (process.ppid !== owner) process.kill(-process.pid, "SIGKILL"); }, 250);
`;

export const watchOwner = () => new Worker(watcherSource, { eval: true }).unref();

// For an Electron main script that is plain CommonJS.
export const watcherCommonJs = `new (require("node:worker_threads").Worker)(${JSON.stringify(watcherSource)}, { eval: true }).unref();\n`;
