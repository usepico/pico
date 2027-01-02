import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { launcherStatus } from "./launcher.ts";
import { ExitCode, ExitWith, type Target } from "./target.ts";

export const status = (target: Target) =>
  Effect.gen(function* () {
    const { launcher, running, current, staged, exited } = yield* launcherStatus(target);
    const daemon = launcher?.daemon;
    const lines = [
      `pico is ${launcher === null ? "not running" : launcher.stopping ? "stopping" : "running"} for ${target.home}`,
      ...(launcher === null
        ? []
        : [
            ...(launcher.stopping
              ? [`launcher: pid ${launcher.pid}, stopping`]
              : [
                  `launcher: pid ${launcher.pid}`,
                  daemon == null
                    ? "daemon: none, between restarts"
                    : `daemon: pid ${daemon.pid}, ${daemon.ready ? "ready" : "starting"}`,
                ]),
            `running: ${running ?? "none"}`,
          ]),
      `current: ${current ?? "none"}`,
      `staged: ${staged === null ? "none" : `${staged.version}, ${staged.failures.length} failed starts`}`,
      ...(launcher === null && exited !== null
        ? [`last exit: pico-launcher pid ${exited.pid} exited with code ${exited.code}`]
        : []),
    ];
    yield* Console.log(lines.join("\n"));
    if (launcher === null) return yield* new ExitWith({ code: ExitCode.notRunning });
  });
