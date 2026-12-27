import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { Connection, type Link } from "./connection.ts";

type Shape = Context.Service.Shape<typeof Daemon>;
type AnyAction = Parameters<Shape["call"]>[0] | Parameters<Shape["subscribe"]>[0];

const failed = (message: string, invalid = false): DaemonFailed =>
  invalid ? { _tag: "Failed", message, invalid } : { _tag: "Failed", message };

const oneLine = (error: { readonly message: string }) =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

export const encoded = (action: AnyAction, input: unknown) =>
  Schema.encodeUnknownEffect(action.input)(input).pipe(
    Effect.mapError((error) => failed(`invalid input for ${action.name}: ${oneLine(error)}`)),
  );

const unanswered = (failure: DaemonFailed): DaemonFailed => ({ ...failure, mayHaveRun: true });

const decoded = <A extends AnyAction>(action: A, output: unknown) =>
  Schema.decodeUnknownEffect(action.output)(output).pipe(
    Effect.mapError((error) => failed(`invalid output from ${action.name}: ${oneLine(error)}`)),
  ) as Effect.Effect<A["output"]["Type"], DaemonFailed>;

// The answers of one subscription for each connection to pico/server, whose input is read when that
// connection starts; none starts without one. A subscription that fails starts again on the next
// connection.
export const subscribeEachLink = <A extends Parameters<Shape["subscribe"]>[0]>(
  { links }: Context.Service.Shape<typeof Connection>,
  action: A,
  input: Stream.Stream<Schema.Json, DaemonFailed>,
): Stream.Stream<Exit.Exit<A["output"]["Type"], DaemonFailed>> =>
  Stream.switchMap(links, (link) =>
    link._tag !== "Connected"
      ? Stream.empty
      : input.pipe(
          Stream.flatMap((json) => Stream.unwrap(link.client.subscribe(action.name, json))),
          Stream.catchTags({
            Disconnected: () => Stream.empty,
            ActionFailed: (error) =>
              Stream.fail(failed(error.message, error.reason._tag === "Invalid")),
          }),
          Stream.mapEffect((output) => decoded(action, output)),
          Stream.map(Exit.succeed),
          Stream.catch((error) => Stream.succeed(Exit.fail(error))),
        ),
  );

// The codes with which pico answers for an action that it stopped waiting for.
const endedEarly: ReadonlySet<string> = new Set(["timeout", "interrupted"]);

const offlineReason = (link: Exclude<Link, { readonly _tag: "Connected" }>) =>
  link._tag === "Connecting" ? "not connected to pico/server yet" : link.reason;

// Daemon for plugin front-end code over the window's one connection to pico/server: inputs and
// outputs cross it as JSON, encoded and decoded with the action's own schemas.
export const DaemonLive = Layer.effect(
  Daemon,
  Effect.gen(function* () {
    const connection = yield* Connection;
    return Daemon.of({
      call: (action, input) =>
        Effect.gen(function* () {
          const json = yield* encoded(action, input);
          const link = yield* connection.link;
          if (link._tag !== "Connected")
            return yield* Effect.fail<DaemonFailed>({
              _tag: "Offline",
              reason: offlineReason(link),
            });
          const outcome = yield* link.client.call(action.name, json).pipe(
            // Its own message names what the socket reported, such as SocketReadError.
            Effect.mapError(() =>
              unanswered({ _tag: "Offline", reason: "lost the connection to pico/server" }),
            ),
          );
          if (outcome._tag === "Success")
            return yield* Effect.mapError(decoded(action, outcome.output), unanswered);
          const failure = failed(outcome.message, outcome.code === "invalid");
          return yield* Effect.fail(endedEarly.has(outcome.code) ? unanswered(failure) : failure);
        }),
      subscribe: (action, input) =>
        Stream.unwrap(
          Effect.map(encoded(action, input), (json) =>
            subscribeEachLink(connection, action, Stream.succeed(json)).pipe(
              Stream.mapEffect((answer) => answer),
            ),
          ),
        ),
    });
  }),
);
