import * as Argument from "effect/cli/Argument";
import * as Cause from "effect/Cause";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Subscribe } from "@pico/protocol";
import { inputArgument, parsedInput, sessionFlag, sessionOf } from "./call-command.ts";
import { daemonClient, lostConnection } from "./daemon-connection.ts";
import { Refused } from "./exit-code.ts";
import { compactJson } from "./json-text.ts";
import { fitted } from "./request-size.ts";
import { printLines } from "./stdout.ts";
import { stdoutGone } from "./stdout-gone.ts";

const streamArgument = Argument.String("action").pipe(
  Argument.withDescription("The stream query's name, such as plugins_watch"),
);

const fittedSubscribe = fitted(Subscribe.payloadSchema);

export const subscribeCommand = Command.make(
  "subscribe",
  { action: streamArgument, input: inputArgument, session: sessionFlag },
  Effect.fnUntraced(function* ({ action, input, session }) {
    const payload = yield* fittedSubscribe({
      action,
      input: yield* parsedInput(input),
      ...sessionOf(session),
    });
    const client = yield* daemonClient;
    yield* printLines(
      client.Subscribe(payload).pipe(
        Stream.catchCauseIf(Cause.hasInterruptsOnly, () =>
          Stream.fail(
            new Refused({ code: "interrupted", message: "the daemon interrupted the stream" }),
          ),
        ),
        Stream.mapEffect(compactJson),
        Stream.catchTags({
          ActionFailed: (failed) =>
            Stream.fail(
              new Refused({ code: failed.reason._tag.toLowerCase(), message: failed.message }),
            ),
          RpcClientError: (error) => Stream.fromEffect(lostConnection("")(error)),
        }),
      ),
    ).pipe(Effect.raceFirst(stdoutGone));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Subscribe to a stream query and print each item as one line of JSON until the stream ends.",
  ),
);
