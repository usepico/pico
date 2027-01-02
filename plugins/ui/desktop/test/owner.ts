import { Worker } from "node:worker_threads";

// No finalizer runs after a SIGKILL of the test process, so a child ends itself. Playwright makes Electron its own group leader and vitest SIGKILLs a worker 500 ms after SIGTERM, so only a thread inside Electron ends it; Windows has no negative pids.
const ownerVariable = "PICO_TEST_OWNER";

export const ownedBy = (pid: number) => ({ [ownerVariable]: String(pid) });

// An app that starts again has no parent but init, so a test of that sets this variable, and the app then lives as long as
// the owner does.
const survivesRestartVariable = "PICO_TEST_OWNER_SURVIVES_RESTART";

const watcherSource = (gone: string) => `
const owner = Number(process.env.${ownerVariable});
const alive = () => {
  try {
    process.kill(owner, 0);
    return true;
  } catch {
    return false;
  }
};
if (owner > 0 && process.platform !== "win32") {
  const timer = setInterval(() => {
    if (process.env.${survivesRestartVariable} === undefined ? process.ppid === owner : alive()) return;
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
