import * as Effect from "effect/Effect";
import { ActionFailed } from "@usepico/kernel-api";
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
export const reap = (pgid: number, id: string) =>
  windows
    ? Effect.void
    : Effect.promise(async () => {
        const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "pgid=,args="], {
          stdio: ["ignore", "pipe", "ignore"],
        });
        const lines = (await new Response(ps.stdout).text()).split("\n");
        await ps.exited;
        const ours = lines.some((line) => {
          const [, group, args] = /^\s*(\d+)\s+(.*)$/u.exec(line) ?? [];
          return Number(group) === pgid && args?.includes(id) === true;
        });
        if (ours) process.kill(-pgid, "SIGKILL");
      }).pipe(Effect.ignore);

// One snapshot for any number of commands: the group of every process whose arguments start the
// wrapper of one. unixLaunch gives the wrapper, and the subshell that times it out, the arguments
// "pico-shell <dir> <timeout>"; a process that only names the id, such as `tail -f <dir>/out`, never
// has the directory followed by a space after "pico-shell".
export const carriers = <Id extends string>(dirs: ReadonlyMap<Id, string>) =>
  Effect.tryPromise({
    try: async () => {
      const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "pgid=,args="], {
        stdio: ["ignore", "pipe", "ignore"],
      });
      const text = await new Response(ps.stdout).text();
      if ((await ps.exited) !== 0) throw new Error("ps failed");
      const groups = new Map<Id, number>();
      for (const line of text.split("\n")) {
        const [, group, args] = /^\s*(\d+)\s+(.*)$/u.exec(line) ?? [];
        for (const [id, dir] of dirs)
          if (args?.includes(`pico-shell ${dir} `) === true) groups.set(id, Number(group));
      }
      return groups;
    },
    catch: () => ActionFailed.failed("pico/shell could not list the processes of the machine"),
  });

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
