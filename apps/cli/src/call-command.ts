import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Call } from "@pico/protocol";
import { daemonClient, lostConnection } from "./daemon-connection.ts";
import { Refused, UsageError } from "./exit-code.ts";
import { parsedJson, prettyJson } from "./json-text.ts";
import { fitted, limitText } from "./request-size.ts";
import { stdinText } from "./stdin.ts";
import { print } from "./stdout.ts";

type CallPayload = typeof Call.payloadSchema.Type;
type SessionId = NonNullable<CallPayload["session"]>;

const actionArgument = Argument.String("action").pipe(
  Argument.withDescription("The action's name, such as plugins_list"),
);

export const inputArgument = Argument.String("input-json").pipe(
  Argument.optional,
  Argument.withDescription(
    `The action's input as one JSON value, or - to read it from stdin; {} when left out; the request with it must fit in ${limitText}`,
  ),
);

export const sessionFlag = Flag.String("session").pipe(
  Flag.withSchema(Call.payloadSchema.fields.session),
  Flag.optional,
  Flag.withMetavar("<id>"),
  Flag.withDescription("The session the action runs for, a ULID"),
);

const timeoutFlag = Flag.Int("timeout").pipe(
  Flag.withSchema(Call.payloadSchema.fields.timeout),
  Flag.optional,
  Flag.withMetavar("<ms>"),
  Flag.withDescription(
    "Milliseconds the daemon lets the action run; overrides the action's own timeout",
  ),
);

const parsedFrom = (source: string, text: string) =>
  parsedJson(text).pipe(
    Effect.mapError(
      (error) => new UsageError({ message: `${source} is not JSON: ${error.message}` }),
    ),
  );

export const parsedInput = Effect.fnUntraced(function* (input: Option.Option<string>) {
  const text = Option.getOrElse(input, () => "{}");
  if (text !== "-") return yield* parsedFrom("the input", text);
  const stdin = yield* stdinText;
  if (stdin.trim() === "")
    return yield* new UsageError({
      message: "stdin is empty; - reads the input as JSON from stdin",
    });
  return yield* parsedFrom("stdin", stdin);
});

export const sessionOf = (session: Option.Option<SessionId>) =>
  Option.match(session, { onNone: () => ({}), onSome: (id) => ({ session: id }) });

const fittedCall = fitted(Call.payloadSchema);

export const answered = Effect.fnUntraced(function* (payload: CallPayload) {
  yield* fittedCall(payload);
  const client = yield* daemonClient;
  const outcome = yield* client
    .Call(payload)
    .pipe(Effect.catch(lostConnection("; the call may or may not have taken effect")));
  if (outcome._tag === "Failure")
    return yield* new Refused({ code: outcome.code, message: outcome.message });
  return outcome.output;
});

export const callCommand = Command.make(
  "call",
  { action: actionArgument, input: inputArgument, session: sessionFlag, timeout: timeoutFlag },
  Effect.fnUntraced(function* ({ action, input, session, timeout }) {
    const output = yield* answered({
      action,
      input: yield* parsedInput(input),
      ...sessionOf(session),
      ...Option.match(timeout, { onNone: () => ({}), onSome: (millis) => ({ timeout: millis }) }),
    });
    yield* print(yield* prettyJson(output));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Call an action and print its output as JSON. A failure prints <code>: <message> on stderr.",
  ),
);
