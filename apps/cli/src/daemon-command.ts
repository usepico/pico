import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { daemonUrl, protocolVersion } from "@pico/protocol";
import { daemonFile, mismatchText, reached } from "./daemon-connection.ts";
import { prettyJson } from "./json-text.ts";
import { print } from "./stdout.ts";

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
    const version = yield* reached(file).pipe(
      Effect.as(protocolVersion),
      Effect.catchTag("ProtocolMismatch", (mismatch) =>
        Effect.as(Console.error(`pico-agent: ${mismatchText(mismatch)}`), mismatch.daemon),
      ),
    );
    const info = { home, pid: file.pid, url: daemonUrl(file.port), protocolVersion: version };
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
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Print the running daemon's home, pid, url and protocol version. --json adds its token.",
  ),
);

export const daemonCommand = Command.make("daemon").pipe(
  Command.withDescription("Show the running daemon."),
  Command.withSubcommands([infoCommand]),
);
