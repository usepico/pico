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
import * as Option from "effect/Option";
import * as Param from "effect/cli/Param";
import * as Path from "effect/Path";
import type * as Runtime from "effect/Runtime";
import { ExitCode, reported, teardown as daemonTeardown } from "@usepico/daemon/exit-code";
import {
  type Lifecycle,
  lifecycle,
  lifecycleCommands,
  runLifecycle,
} from "./lifecycle/commands.ts";
import { handedOverFlag, stopThenStart } from "./lifecycle/restart.ts";
import { ExitWith, targetOf } from "./lifecycle/target.ts";
import { check } from "./plugins/check.ts";
import { install } from "./plugins/install.ts";
import { interruptedExit, wasInterrupted } from "./interrupted.ts";
import { release, versionOf } from "./release.ts";
import { update } from "./update/update.ts";

const pathFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(description),
    Flag.filter(
      (value) => value !== "",
      () => "a path",
    ),
    Flag.mapEffect((value) => Path.Path.useSync((path) => path.resolve(value))),
  );

const homeFlag = pathFlag("home", "Path to the pico home");

const checkoutFlag = pathFlag("checkout", "Path to a usepico/pico checkout to build pico from");

const restricted = Flag.Boolean("restricted").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "Start a fixed set of pico's own plugins, with no user plugin, and read no pico.toml; pico-launcher passes this after a refused start",
  ),
);

const download = Flag.Boolean("download").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "Download the new version and stop there: pico keeps running as it is, and a later `usepico update` installs it without fetching the same files again",
  ),
);

const relay = Flag.optional(
  Flag.String("relay").pipe(
    Flag.withMetavar("wss://relay.example"),
    Flag.withDescription(
      "Turn on pico/relay and save its address first, such as wss://relay.example; restarts pico when the relay was not running yet",
    ),
  ),
);

const handedOver = Param.withHidden(Flag.Boolean(handedOverFlag).pipe(Flag.withDefault(false)));

// The helper of `update` is handed the version that the command checked.
const updateHandedOver = Param.withHidden(Flag.optional(Flag.String(handedOverFlag)));

interface UpdateOptions {
  readonly checkout: Option.Option<string>;
  readonly download: boolean;
  readonly handedOver: Option.Option<string>;
}

const commands = <A, E, R>(
  Home: GlobalFlag.Setting<"home", A>,
  run: {
    readonly daemon: (home: A, restricted: boolean) => Effect.Effect<void, E, R>;
    readonly version: Effect.Effect<void, E, R>;
    readonly lifecycle: (command: Lifecycle, home: A) => Effect.Effect<void, E, R>;
    readonly handedOver: (home: A) => Effect.Effect<void, E, R>;
    readonly update: (home: A, options: UpdateOptions) => Effect.Effect<void, E, R>;
    readonly pair: (home: A, relay: Option.Option<string>) => Effect.Effect<void, E, R>;
    readonly plugins: {
      readonly check: (home: A) => Effect.Effect<void, E, R>;
      readonly install: (home: A) => Effect.Effect<void, E, R>;
    };
  },
) =>
  Command.make("usepico").pipe(
    Command.withSubcommands([
      Command.make("daemon", { restricted }, ({ restricted }) =>
        Home.use((home) => run.daemon(home, restricted)),
      ).pipe(Command.withDescription("Run the pico daemon on the home")),
      Command.make("version", {}, () => run.version).pipe(
        Command.withDescription("Print the version of this build"),
      ),
      ...lifecycleCommands.map((command) =>
        Command.make(command, command === "restart" ? { handedOver } : {}, (flags) =>
          Home.use((home) =>
            "handedOver" in flags && flags.handedOver
              ? run.handedOver(home)
              : run.lifecycle(command, home),
          ),
        ).pipe(Command.withDescription(lifecycle[command].description)),
      ),
      Command.make(
        "update",
        { checkout: Flag.optional(checkoutFlag), download, handedOver: updateHandedOver },
        (options) => Home.use((home) => run.update(home, options)),
      ).pipe(
        Command.withDescription(
          "Update pico to the newest version, fetching only the files that changed, and restart pico for the home if it runs. --checkout builds a checkout instead",
        ),
      ),
      Command.make("pair", { relay }, ({ relay }) =>
        Home.use((home) => run.pair(home, relay)),
      ).pipe(
        Command.withDescription(
          "Print the QR code and link that pair a phone with the pico that runs for the home",
        ),
      ),
      Command.make("plugins").pipe(
        Command.withDescription("Check and install the user's plugins in the home's user/plugins/"),
        Command.withSubcommands([
          Command.make("check", {}, () => Home.use((home) => run.plugins.check(home))).pipe(
            Command.withDescription(
              "Type-check and build the user's plugins as a start does, without starting or changing pico",
            ),
          ),
          Command.make("install", {}, () => Home.use((home) => run.plugins.install(home))).pipe(
            Command.withDescription(
              "Install the npm packages that the user's plugins list, with pico's Bun; pico keeps running as it is",
            ),
          ),
        ]),
      ),
    ]),
  );

const Home = GlobalFlag.Setting("home")({ flag: homeFlag });

const daemon = (home: string, restricted: boolean) =>
  Effect.promise(() => import("@usepico/daemon")).pipe(
    Effect.onError(reported),
    Effect.flatMap((Daemon) =>
      Effect.flatMap(versionOf(release), (version) =>
        Daemon.daemon(home, release, version, { restricted }),
      ),
    ),
  );

const pair = (home: string, relay: Option.Option<string>) =>
  Effect.flatMap(
    Effect.promise(() => import("./pair/pair.ts")),
    (Pair) => Pair.pair(home, relay),
  );

const runtime = commands(Home, {
  daemon,
  version: Effect.flatMap(versionOf(release), Console.log),
  lifecycle: runLifecycle,
  handedOver: (home) => Effect.flatMap(targetOf(home, "restart"), stopThenStart),
  update: (home, options) =>
    Effect.flatMap(targetOf(home, "update"), (target) => update(target, options)),
  pair,
  plugins: { check, install },
}).pipe(Command.withGlobalFlags([Home]));

// Effect CLI answers --help before it reports a parse error, so `daemon --help --nope` would exit 0.
// This copy parses --help as a plain flag and lets --home and --checkout be missing, so it fails only
// on the errors that --help would hide, and its commands do nothing.
const MaybeHome = GlobalFlag.Setting("home")({ flag: Flag.optional(homeFlag) });

const parsed = commands(MaybeHome, {
  daemon: () => Effect.void,
  version: Effect.void,
  lifecycle: () => Effect.void,
  handedOver: () => Effect.void,
  update: () => Effect.void,
  pair: () => Effect.void,
  plugins: { check: () => Effect.void, install: () => Effect.void },
}).pipe(
  Command.withGlobalFlags([GlobalFlag.Setting("help")({ flag: GlobalFlag.Help.flag }), MaybeHome]),
);

const usageErrors = (version: string) =>
  Command.run(parsed, { version }).pipe(
    Effect.catchIf(
      (error) => error._tag === "ShowHelp" && error.errors.length === 0,
      () => Effect.void,
    ),
    Effect.provideService(CliOutput.Presenter, {
      present: (event) =>
        event._tag === "InvalidInvocation"
          ? CliOutput.defaultPresenter.present(event)
          : Effect.void,
    }),
    Effect.provideService(CliConfig.CliConfig, CliConfig.make({ builtIns: [] })),
  );

const run = (version: string) =>
  Command.run(runtime, { version }).pipe(
    Effect.provideService(CliConfig.CliConfig, CliConfig.make({ builtIns: [GlobalFlag.Help] })),
  );

const teardown: Runtime.Teardown = (exit, onExit) => {
  const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
  return Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) && wasInterrupted()
    ? onExit(interruptedExit)
    : CliError.isCliError(failure)
      ? onExit(ExitCode.usage)
      : failure instanceof ExitWith
        ? onExit(failure.code)
        : daemonTeardown(exit, onExit);
};

BunRuntime.runMain(
  Effect.flatMap(versionOf(release), (version) =>
    Effect.andThen(usageErrors(version), run(version)),
  ).pipe(Effect.provide(BunServices.layer), Effect.provideService(Logger.LogToStderr, true)),
  { disableErrorReporting: true, teardown },
);
