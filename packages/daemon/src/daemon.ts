import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Host from "@usepico/host";
import { openPage } from "@usepico/page-build";
import type { Started } from "@usepico/page-build/page";
import { builtins } from "./builtins.ts";
import { ExitCode, reported } from "./exit-code.ts";
import { holdHomeLock } from "./home-lock.ts";
import { userHome } from "./homedir.ts";
import { Restart } from "./restart.ts";
import { checkConfig } from "./user-plugins.ts";
import { restrictedPreset } from "./restricted-preset.ts";
import { failedStartsOf } from "./failed-starts.ts";
import { refuseConfig, refuseStart } from "./start-refused.ts";

type Stop = "restart" | "launcher gone";

const launcherPidVariable = "PICO_LAUNCHER_PID";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
};

// kill(pid, 0) also succeeds for a zombie, which a launcher stays until its own parent reaps it.
const zombie = (pid: string) =>
  ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
    spawner.string(ChildProcess.make("ps", ["-o", "stat=", "-p", pid])),
  ).pipe(
    Effect.map((state) => state.trimStart().startsWith("Z")),
    Effect.orElseSucceed(() => false),
  );

// pico-launcher names itself in PICO_LAUNCHER_PID and holds the daemon's stdin open while it lives.
// A process the daemon starts inherits the variable, but its parent is not that live launcher.
// A launcher killed before this check has already handed the daemon to init. ps runs before
// kill(pid, 0), so a launcher reaped between the two still counts as dead.
const startedByLauncher = (launcher: string | undefined) =>
  launcher === undefined
    ? Effect.succeed(false)
    : launcher === String(process.ppid)
      ? Effect.succeed(true)
      : Effect.map(zombie(launcher), (gone) => gone || !alive(Number(launcher)));

const launcherGone = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  yield* Stream.runDrain(stdio.stdin).pipe(Effect.ignore({ log: true }));
});

export const daemon = (
  home: string,
  release: string,
  version: string,
  options: { readonly restricted: boolean },
) =>
  Effect.gen(function* () {
    yield* holdHomeLock(home);
    const homedir = yield* userHome;
    const fs = yield* FileSystem.FileSystem;
    const stop = yield* Deferred.make<Stop>();
    const launcher = Bun.env[launcherPidVariable];
    const startedBy = (yield* startedByLauncher(launcher)) ? launcher : undefined;
    if (startedBy !== undefined)
      yield* Effect.forkScoped(
        Effect.andThen(launcherGone, Deferred.succeed(stop, "launcher gone")),
      );
    const scope = yield* Effect.scope;
    // The kernel interrupts the calls still running when it shuts down, so the restart call ends first.
    const restart = Effect.flatMap(Effect.fiber, (handler) =>
      Effect.forkIn(Effect.andThen(Fiber.await(handler), Deferred.succeed(stop, "restart")), scope),
    );
    const serve = Effect.gen(function* () {
      const started = yield* Deferred.make<Started>();
      const switching = yield* Deferred.make<Host.Switching>();
      const restricted = options.restricted ? { preset: restrictedPreset } : undefined;
      const restrictedStart = options.restricted
        ? {
            id: crypto.randomUUID(),
            failures: yield* failedStartsOf(home),
            home,
            log: `${home}/logs/launcher.log`,
          }
        : null;
      const host = yield* Layer.build(
        Host.layer({
          home,
          homedir,
          release,
          version,
          launcher: startedBy,
          plugins: builtins(
            home,
            Effect.asVoid(restart),
            Deferred.await(started),
            Deferred.await(switching),
            Effect.provideService(checkConfig({ home, release }), FileSystem.FileSystem, fs),
          ),
          refuseStart: refuseStart(home, fs),
          ...(restricted === undefined ? {} : { restricted }),
        }),
      ).pipe(Effect.catchTag("BadConfig", refuseConfig(home)));
      const report = Context.get(host, Host.Report);
      yield* Deferred.succeed(switching, yield* Host.switching(home, report));
      const { page, plugins } = report;
      const answer = {
        page,
        plugins: plugins.map((row) => ({ ...row, name: row.name ?? null })),
        restricted: restrictedStart,
      };
      yield* openPage(home, answer);
      yield* Deferred.succeed(started, answer);
      yield* Console.log(Host.reportText(report));
      yield* Console.log("pico-daemon ready");
      return yield* Effect.never;
    });
    return yield* Effect.raceFirst(serve, Deferred.await(stop));
  }).pipe(
    Effect.scoped,
    Effect.onError(reported),
    Effect.flatMap((reason) =>
      reason === "restart"
        ? Effect.fail(new Restart())
        : // NodeRuntime exits by itself only after a signal or on a nonzero code, and I/O that a stopped
          // boot left pending would keep the process alive.
          Effect.sync(() => process.exit(ExitCode.ok)),
    ),
  );
