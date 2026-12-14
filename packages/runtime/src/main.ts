import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Cause from "effect/Cause";
import * as CliConfig from "effect/cli/CliConfig";
import * as CliError from "effect/cli/CliError";
import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import type * as Runtime from "effect/Runtime";
import { ExitCode, reported, teardown as daemonTeardown } from "@pico/daemon/exit-code";
import {
  type Lifecycle,
  lifecycle,
  lifecycleCommands,
  runLifecycle,
} from "./lifecycle/commands.ts";
import { ExitWith } from "./lifecycle/target.ts";
import { version } from "./version.ts";

const homeFlag = Flag.String("home").pipe(
  Flag.withDescription("Path to the pico home"),
  Flag.filter(
    (home) => home !== "",
    () => "a path",
  ),
  Flag.mapEffect((home) => Path.Path.useSync((path) => path.resolve(home))),
);

const commands = <A, E, R>(
  Home: GlobalFlag.Setting<"home", A>,
  run: {
    readonly daemon: (home: A) => Effect.Effect<void, E, R>;
    readonly version: Effect.Effect<void>;
    readonly lifecycle: (command: Lifecycle, home: A) => Effect.Effect<void, E, R>;
  },
) =>
  Command.make("pico-runtime").pipe(
    Command.withSubcommands([
      Command.make("daemon", {}, () => Home.use(run.daemon)).pipe(
        Command.withDescription("Run the pico daemon on the home"),
      ),
      Command.make("version", {}, () => run.version).pipe(
        Command.withDescription("Print the version of this build"),
      ),
      ...lifecycleCommands.map((command) =>
        Command.make(command, {}, () => Home.use((home) => run.lifecycle(command, home))).pipe(
          Command.withDescription(lifecycle[command].description),
        ),
      ),
    ]),
  );

const Home = GlobalFlag.Setting("home")({ flag: homeFlag });

// pi-natives reads PI_NATIVES_DIR when its module evaluates, and a compiled binary extracts the addon
// it carries there, else under ~/.omp. The entry sets the variable from --home before it loads the
// daemon, so no module the daemon reaches can evaluate pi-natives first.
const daemon = (home: string) =>
  Effect.sync(() => {
    Bun.env.PI_NATIVES_DIR = `${home}/cache/natives`;
  }).pipe(
    Effect.andThen(Effect.promise(() => import("@pico/daemon"))),
    Effect.onError(reported),
    Effect.flatMap((Daemon) => Daemon.daemon(home)),
  );

const runtime = commands(Home, {
  daemon,
  version: Console.log(version),
  lifecycle: runLifecycle,
}).pipe(Command.withGlobalFlags([Home]));

// Effect CLI answers --help before it reports a parse error, so `daemon --help --nope` would exit 0.
// This copy parses --help as a plain flag and lets --home be missing, so it fails only on the errors
// that --help would hide, and its commands do nothing.
const MaybeHome = GlobalFlag.Setting("home")({ flag: Flag.optional(homeFlag) });

const parsed = commands(MaybeHome, {
  daemon: () => Effect.void,
  version: Effect.void,
  lifecycle: () => Effect.void,
}).pipe(
  Command.withGlobalFlags([GlobalFlag.Setting("help")({ flag: GlobalFlag.Help.flag }), MaybeHome]),
);

const usageErrors = Command.run(parsed, { version }).pipe(
  Effect.catchIf(
    (error) => error._tag === "ShowHelp" && error.errors.length === 0,
    () => Effect.void,
  ),
  Effect.provideService(CliOutput.Presenter, {
    present: (event) =>
      event._tag === "InvalidInvocation" ? CliOutput.defaultPresenter.present(event) : Effect.void,
  }),
  Effect.provideService(CliConfig.CliConfig, CliConfig.make({ builtIns: [] })),
);

const run = Command.run(runtime, { version }).pipe(
  Effect.provideService(CliConfig.CliConfig, CliConfig.make({ builtIns: [GlobalFlag.Help] })),
);

const teardown: Runtime.Teardown = (exit, onExit) => {
  const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
  return CliError.isCliError(failure)
    ? onExit(ExitCode.usage)
    : failure instanceof ExitWith
      ? onExit(failure.code)
      : daemonTeardown(exit, onExit);
};

BunRuntime.runMain(
  Effect.andThen(usageErrors, run).pipe(
    Effect.provide(BunServices.layer),
    Effect.provideService(Logger.LogToStderr, true),
  ),
  { disableErrorReporting: true, teardown },
);
