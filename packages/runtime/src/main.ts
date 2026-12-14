import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Cause from "effect/Cause";
import * as CliConfig from "effect/cli/CliConfig";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import type * as Runtime from "effect/Runtime";
import * as Daemon from "@pico/daemon";
import { version } from "./version.ts";

const Home = GlobalFlag.Setting("home")({
  flag: Flag.String("home").pipe(
    Flag.withDescription("Path to the pico home"),
    Flag.filter(
      (home) => home !== "",
      () => "a path",
    ),
    Flag.mapEffect((home) => Path.Path.useSync((path) => path.resolve(home))),
  ),
});

const daemon = Command.make("daemon", {}, () => Home.use(Daemon.daemon)).pipe(
  Command.withDescription("Run the pico daemon on the home"),
);

const versionCommand = Command.make("version", {}, () => Console.log(version)).pipe(
  Command.withDescription("Print the version of this build"),
);

const runtime = Command.make("pico-runtime").pipe(
  Command.withSubcommands([daemon, versionCommand]),
  Command.withGlobalFlags([Home]),
);

const teardown: Runtime.Teardown = (exit, onExit) =>
  Exit.isFailure(exit) && CliError.isCliError(Cause.squash(exit.cause))
    ? onExit(Daemon.ExitCode.usage)
    : Daemon.teardown(exit, onExit);

BunRuntime.runMain(
  Command.run(runtime, { version }).pipe(
    Effect.provide(BunServices.layer),
    Effect.provideService(CliConfig.CliConfig, CliConfig.make({ builtIns: [GlobalFlag.Help] })),
    Effect.provideService(Logger.LogToStderr, true),
  ),
  { disableErrorReporting: true, teardown },
);
