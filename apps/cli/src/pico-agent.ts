import * as BunServices from "@effect/platform-bun/BunServices";
import * as CliConfig from "effect/cli/CliConfig";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { protocolVersion } from "@pico/protocol";
import { callCommand } from "./call-command.ts";
import { daemonCommand } from "./daemon-command.ts";
import { reported } from "./exit-code.ts";
import { helpPresenter } from "./help.ts";
import { HomeFlag } from "./home.ts";
import { pluginsCommand } from "./plugins-command.ts";
import { subscribeCommand } from "./subscribe-command.ts";

const root = Command.make("pico-agent").pipe(
  Command.withDescription(
    "Send one request to the running pico daemon, print its answer, and exit.",
  ),
  Command.withSubcommands([callCommand, subscribeCommand, pluginsCommand, daemonCommand]),
  Command.withGlobalFlags([HomeFlag]),
);

export const picoAgent = Command.run(root, { version: `protocol ${protocolVersion}` }).pipe(
  Effect.onError(reported),
  Effect.provide(
    Layer.mergeAll(CliConfig.layer({ builtIns: [GlobalFlag.Help] }), helpPresenter).pipe(
      Layer.provideMerge(BunServices.layer),
    ),
  ),
);
