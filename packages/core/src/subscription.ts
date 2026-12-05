import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ActionFailed, Call, HandlerServices, Outcome } from "@pico/plugin-api";
import { decide, type Registration } from "./action-call.ts";
import { raised } from "./actions.ts";
import { CallChain, type Link } from "./call-chain.ts";
import { type Code, died, failure, handlerFailure, logged, type Registered } from "./invoke.ts";

export interface Subscriber {
  readonly call: Call;
  readonly link: Link;
  readonly input: Schema.Json;
}

const refused = (code: Code, message: string) => Stream.fromEffect(raised(failure(code, message)));

const isJson = Schema.is(Schema.Json);

const itemOf = (call: Call, entry: Registered, item: unknown) =>
  Effect.gen(function* () {
    const encoded = yield* Schema.encodeUnknownEffect(entry.action.output)(item);
    if (!isJson(encoded))
      return yield* logged(
        call,
        entry,
        encoded,
        `${call.action} streamed an item that is not JSON`,
      );
    return { _tag: "Success", output: encoded } satisfies Outcome;
  }).pipe(
    Effect.catchTag("SchemaError", (error) =>
      logged(call, entry, error, `${call.action} streamed an item its schema rejects`),
    ),
    Effect.flatMap((outcome) =>
      outcome._tag === "Success" ? Effect.succeed(outcome.output) : raised(outcome),
    ),
  );

export const subscription = (
  entry: Registered,
  handlers: ReadonlyArray<Registration>,
  { call, link, input }: Subscriber,
): Stream.Stream<Schema.Json, ActionFailed, HandlerServices> =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Deferred.succeed(link.returned, undefined));
      if (!entry.stream)
        return refused(
          "invalid",
          `${call.action} is not a stream query, so it cannot be subscribed to; call it instead`,
        );
      const { action, handler } = entry;
      if (action.session && call.session === undefined)
        return refused("invalid", `${call.action} needs a session`);
      const decision = yield* decide(handlers, call, action, input);
      if (decision._tag === "Block") return refused("denied", decision.message);
      const decoded = yield* Effect.result(
        Schema.decodeEffect(action.input)(decision.input, { onExcessProperty: "error" }),
      );
      if (Result.isFailure(decoded))
        return refused("invalid", `${call.action} rejects its input: ${decoded.failure.message}`);
      return Stream.suspend(() => handler.run(decoded.success, call)).pipe(
        Stream.catch((error) => Stream.fromEffect(raised(handlerFailure(error)))),
        Stream.mapEffect((item) => itemOf(call, entry, item)),
      );
    }),
  ).pipe(
    Stream.catchCauseIf(Cause.hasDies, (cause) =>
      Stream.fromEffect(Effect.flatMap(died(call, entry, cause), raised)),
    ),
    Stream.provideService(CallChain, link),
  );
