import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { daemonUrl, type ProtocolMismatch, protocolVersion } from "@pico/protocol";
import { daemonFile, mismatchText, reached } from "./daemon-connection.ts";
import { prettyJson } from "./json-text.ts";
import { restartCommand } from "./restart-command.ts";
import { startCommand } from "./start-command.ts";
import { statusCommand } from "./status-command.ts";
import { print } from "./stdout.ts";
import { stopCommand } from "./stop-command.ts";

const infoCommand = Command.make(
  "info",
  {
    json: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print JSON that also holds the daemon's token"),
    ),
  },
  Effect.fnUntraced(function* ({ json }) {
    const { home, file } = yield* daemonFile;
    const mismatch = yield* reached(file).pipe(
      Effect.as(Option.none<ProtocolMismatch>()),
      Effect.catchTag("ProtocolMismatch", Effect.succeedSome),
    );
    const info = {
      home,
      pid: file.pid,
      url: daemonUrl(file.port),
      protocolVersion: Option.match(mismatch, {
        onNone: () => protocolVersion,
        onSome: ({ daemon }) => daemon,
      }),
    };
    yield* print(
      json
        ? yield* prettyJson({ ...info, token: file.token })
        : [
            `home: ${info.home}`,
            `pid: ${info.pid}`,
            `url: ${info.url}`,
            `protocol version: ${info.protocolVersion}`,
          ].join("\n"),
    );
    if (Option.isSome(mismatch))
      yield* Console.error(`pico-agent: ${mismatchText(mismatch.value)}`);
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Print the running daemon's home, pid, url and protocol version. --json adds its token.",
  ),
);

export const daemonCommand = Command.make("daemon").pipe(
  Command.withDescription(
    "Show the running daemon, or start, stop, restart or show the supervisor that runs it.",
  ),
  Command.withSubcommands([startCommand, stopCommand, restartCommand, statusCommand, infoCommand]),
);
