import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  type Client,
  connectWith,
  Disconnected,
  type Endpoint,
  type NotRunning,
} from "@usepico/server/protocol";
import type { Launch } from "../../launch.ts";
import { readEndpoint } from "./server-file.ts";
import { browserTransport } from "./transport.ts";

const retryAfter = Duration.seconds(1);

const sameEndpoint = (a: Endpoint, b: Endpoint) => a.port === b.port && a.token === b.token;

export type Link =
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Connected"; readonly port: number; readonly client: Client }
  | { readonly _tag: "Disconnected"; readonly reason: string };

export class Connection extends Context.Service<
  Connection,
  { readonly link: Effect.Effect<Link>; readonly links: Stream.Stream<Link> }
>()("pico/ui-desktop/Connection") {
  static readonly layer = (launch: Launch, origin: string) =>
    Layer.effect(
      Connection,
      Effect.gen(function* () {
        const state = yield* SubscriptionRef.make<Link>({ _tag: "Connecting" });
        const connection = Connection.of({
          link: SubscriptionRef.get(state),
          links: SubscriptionRef.changes(state),
        });
        const disconnected = (reason: string) =>
          SubscriptionRef.set(state, { _tag: "Disconnected", reason });
        if (launch._tag === "NoHome") {
          yield* disconnected(launch.problem);
          return connection;
        }
        const read = readEndpoint(launch.serverDir, origin);
        // A websocket to a stopped process waits out its whole open timeout, so while one opens,
        // server.json is read each second and a new endpoint in it ends the wait.
        const movedFrom = (endpoint: Endpoint) =>
          read.pipe(
            Effect.delay(retryAfter),
            Effect.repeat({ while: (next) => sameEndpoint(next, endpoint) }),
          );
        const attempt = (
          endpoint: Endpoint,
        ): Effect.Effect<string, NotRunning, HttpClient.HttpClient> =>
          Effect.gen(function* () {
            const closed = yield* Deferred.make<string>();
            const browser = browserTransport(closed);
            const opened = yield* connectWith(browser.transport, endpoint).pipe(
              Effect.map((client) => ({ client })),
              Effect.raceFirst(
                movedFrom(endpoint).pipe(
                  Effect.map((moved) => ({ moved })),
                  Effect.tap(() => browser.abandon),
                  Effect.tapError(() => browser.abandon),
                ),
              ),
            );
            if ("moved" in opened) return yield* attempt(opened.moved);
            yield* SubscriptionRef.set(state, {
              _tag: "Connected",
              port: endpoint.port,
              client: opened.client,
            });
            return new Disconnected({ detail: yield* Deferred.await(closed) }).message;
          }).pipe(Effect.scoped);
        yield* read.pipe(
          Effect.flatMap(attempt),
          Effect.catchTag("NotRunning", (error) => Effect.succeed(error.message)),
          Effect.flatMap(disconnected),
          Effect.andThen(Effect.sleep(retryAfter)),
          Effect.forever,
          Effect.forkScoped,
        );
        return connection;
      }),
    );
}
