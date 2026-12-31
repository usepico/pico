import { Worker } from "node:worker_threads";

// No finalizer runs after a SIGKILL of the test process, so a child ends itself. Playwright makes Electron its own group leader and vitest SIGKILLs a worker 500 ms after SIGTERM, so only a thread inside Electron ends it; Windows has no negative pids.
const ownerVariable = "PICO_TEST_OWNER";

export const ownedBy = (pid: number) => ({ [ownerVariable]: String(pid) });

const watcherSource = (gone: string) => `
const owner = Number(process.env.${ownerVariable});
if (owner > 0 && process.platform !== "win32") {
  const timer = setInterval(() => {
    if (process.ppid === owner) return;
    clearInterval(timer);
    ${gone}
  }, 250);
}`;

const endGroup = `process.kill(-process.pid, "SIGKILL");`;

// The daemon shares the test's process group, so it is signalled by its own pid; SIGTERM lets it end what it started.
const endSelf = `process.kill(process.pid, "SIGTERM"); setTimeout(() => process.kill(process.pid, "SIGKILL"), 5000);`;

export const watchOwner = () => new Worker(watcherSource(endGroup), { eval: true }).unref();

export const watchOwnerOfDaemon = () => new Worker(watcherSource(endSelf), { eval: true }).unref();

// For an Electron main script that is plain CommonJS.
export const watcherCommonJs = `new (require("node:worker_threads").Worker)(${JSON.stringify(watcherSource(endGroup))}, { eval: true }).unref();\n`;
