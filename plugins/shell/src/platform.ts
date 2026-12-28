import * as Effect from "effect/Effect";
import { unixLaunch } from "./unix.ts";
import { treeKill, windowsLaunch, windowsShell } from "./windows.ts";

export const windows = process.platform === "win32";

export const absolutePath = windows ? /^(?:[A-Za-z]:[\\/]|\\\\)/u : /^\//u;

export const toolName = windows ? "powershell" : "bash";
export const shellName = windows ? "PowerShell" : "bash";

export interface Spawned {
  readonly pid: number;
  readonly exited: Effect.Effect<void>;
}

// Bun.spawn with detached: true calls setsid on Unix, so the wrapper leads a session and process
// group of its own, outlives the daemon, and gets no SIGHUP when the daemon goes.
export const spawn = (dir: string, cwd: string, timeout: number, command: string) =>
  Effect.try({
    try: (): Spawned => {
      const argv = windows
        ? windowsLaunch(windowsShell(Bun.which), dir, timeout, command)
        : unixLaunch(dir, timeout, command);
      const child = Bun.spawn(argv, {
        cwd,
        detached: true,
        stdio: ["ignore", "ignore", "ignore"],
        windowsHide: true,
      });
      child.unref();
      return { pid: child.pid, exited: Effect.asVoid(Effect.promise(() => child.exited)) };
    },
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  });

const errorCode = (error: unknown) =>
  error instanceof Error && "code" in error ? error.code : undefined;

const exists = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== "ESRCH";
  }
};

// Once the wrapper is gone, another process may get its pid.
export const isWrapper = (pid: number, id: string) =>
  Effect.promise(async () => {
    if (!exists(pid)) return false;
    if (windows) return true;
    const ps = Bun.spawn(["ps", "-ww", "-o", "args=", "-p", String(pid)], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const args = await new Response(ps.stdout).text();
    return (await ps.exited) === 0 && args.includes(id);
  });

// The id is in the wrapper's arguments, which -EncodedCommand hides on Windows.
export const carrying = (id: string) =>
  windows
    ? Effect.succeed(false)
    : Effect.promise(async () => {
        const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "args="], {
          stdio: ["ignore", "pipe", "ignore"],
        });
        const args = await new Response(ps.stdout).text();
        await ps.exited;
        return args.includes(id);
      });

// A group outlives its leader while any member lives, and its id names no other group until then.
export const holds = (pgid: number, id: string) =>
  windows
    ? Effect.succeed(false)
    : Effect.promise(async () => {
        const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "pgid=,args="], {
          stdio: ["ignore", "pipe", "ignore"],
        });
        const lines = (await new Response(ps.stdout).text()).split("\n");
        await ps.exited;
        return lines.some((line) => {
          const [, group, args] = /^\s*(\d+)\s+(.*)$/u.exec(line) ?? [];
          return Number(group) === pgid && args?.includes(id) === true;
        });
      }).pipe(Effect.orElseSucceed(() => false));

export const reap = (pgid: number, id: string) =>
  Effect.flatMap(holds(pgid, id), (ours) =>
    ours ? Effect.try(() => process.kill(-pgid, "SIGKILL")).pipe(Effect.ignore) : Effect.void,
  );

export const signalStop = (pid: number) =>
  Effect.try(() => {
    if (windows) Bun.spawnSync(treeKill(pid), { stdio: ["ignore", "ignore", "ignore"] });
    else process.kill(pid, "SIGTERM");
  }).pipe(Effect.ignore);

export const killGroup = (pid: number) =>
  Effect.try(() => {
    if (windows) Bun.spawnSync(treeKill(pid), { stdio: ["ignore", "ignore", "ignore"] });
    else process.kill(-pid, "SIGKILL");
  }).pipe(Effect.ignore);
