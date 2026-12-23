import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Client, Disconnected } from "@usepico/server/protocol";

const retryAfter = Duration.seconds(1);

interface Problem {
  readonly message: string;
}

interface Opened {
  readonly client: Client;
  // Ends when the connection does, with how it ended.
  readonly closed: Effect.Effect<string>;
}

// A pico to connect to. Targets with the same id name the same pico, and port is the loopback port
// it is on, if it is on one. open ends at once when interrupted, and closing its scope closes the
// connection, open or still opening.
export interface Target {
  readonly id: string;
  readonly port?: number | undefined;
  readonly open: Effect.Effect<Opened, Problem, Scope.Scope>;
}

// Where pico is now, or why there is none to connect to.
export type ConnectionSource = Effect.Effect<Target, Problem>;

export type Link =
  | { readonly _tag: "Connecting" }
  | {
      readonly _tag: "Connected";
      readonly port?: number | undefined;
      readonly client: Client;
    }
  | { readonly _tag: "Disconnected"; readonly reason: string };

export class Connection extends Context.Service<
  Connection,
  { readonly link: Effect.Effect<Link>; readonly links: Stream.Stream<Link> }
>()("pico/ui-page/Connection") {
  static readonly layer = (source: ConnectionSource) =>
    Layer.effect(
      Connection,
      Effect.gen(function* () {
        const state = yield* SubscriptionRef.make<Link>({ _tag: "Connecting" });
        // A websocket to a stopped process waits out its whole open timeout, so while a target opens,
        // the source is asked each second and another target ends the wait.
        const movedFrom = ({ id }: Target) =>
          source.pipe(Effect.delay(retryAfter), Effect.repeat({ while: (next) => next.id === id }));
        const attempt = (target: Target): Effect.Effect<string, Problem> =>
          Effect.gen(function* () {
            const opened = yield* target.open.pipe(
              Effect.raceFirst(Effect.map(movedFrom(target), (moved) => ({ moved }))),
            );
            if ("moved" in opened) return opened;
            yield* SubscriptionRef.set(state, {
              _tag: "Connected",
              port: target.port,
              client: opened.client,
            });
            return new Disconnected({ detail: yield* opened.closed }).message;
          }).pipe(
            Effect.scoped,
            Effect.flatMap((ended) =>
              typeof ended === "string" ? Effect.succeed(ended) : attempt(ended.moved),
            ),
          );
        // Started at once, so a source that already knows it has no pico says so before any view
        // reads the state.
        yield* source.pipe(
          Effect.flatMap(attempt),
          Effect.catch(({ message }) => Effect.succeed(message)),
          Effect.flatMap((reason) => SubscriptionRef.set(state, { _tag: "Disconnected", reason })),
          Effect.andThen(Effect.sleep(retryAfter)),
          Effect.forever,
          Effect.forkScoped({ startImmediately: true }),
        );
        return Connection.of({
          link: SubscriptionRef.get(state),
          links: SubscriptionRef.changes(state),
        });
      }),
    );
}
