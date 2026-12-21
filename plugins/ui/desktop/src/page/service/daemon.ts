import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { Connection, type Link } from "./connection.ts";

type Shape = Context.Service.Shape<typeof Daemon>;
type AnyAction = Parameters<Shape["call"]>[0] | Parameters<Shape["subscribe"]>[0];

const failed = (message: string): DaemonFailed => ({ _tag: "Failed", message });

const oneLine = (error: { readonly message: string }) =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

const encoded = (action: AnyAction, input: unknown) =>
  Schema.encodeUnknownEffect(action.input)(input).pipe(
    Effect.mapError((error) => failed(`invalid input for ${action.name}: ${oneLine(error)}`)),
  );

const decoded = <A extends AnyAction>(action: A, output: unknown) =>
  Schema.decodeUnknownEffect(action.output)(output).pipe(
    Effect.mapError((error) => failed(`invalid output from ${action.name}: ${oneLine(error)}`)),
  ) as Effect.Effect<A["output"]["Type"], DaemonFailed>;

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
            Effect.mapError((error): DaemonFailed => ({
              _tag: "Offline",
              reason: error.message,
            })),
          );
          if (outcome._tag === "Failure") return yield* Effect.fail(failed(outcome.message));
          return yield* decoded(action, outcome.output);
        }),
      subscribe: (action, input) =>
        Stream.unwrap(
          Effect.map(encoded(action, input), (json) =>
            Stream.switchMap(connection.links, (link) =>
              link._tag !== "Connected"
                ? Stream.empty
                : Stream.unwrap(link.client.subscribe(action.name, json)).pipe(
                    Stream.catchTags({
                      Disconnected: () => Stream.empty,
                      ActionFailed: (error) => Stream.fail(failed(error.message)),
                    }),
                    Stream.mapEffect((output) => decoded(action, output)),
                  ),
            ),
          ),
        ),
    });
  }),
);
