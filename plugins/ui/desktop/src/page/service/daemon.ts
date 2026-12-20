import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { connectWith, Disconnected } from "@usepico/server/protocol";
import type { Launch } from "../../launch.ts";
import type { ConnectionState } from "../api.ts";
import { readEndpoint } from "./server-file.ts";
import { browserTransport } from "./transport.ts";

const retryAfter = Duration.seconds(1);

export class Daemon extends Context.Service<
  Daemon,
  { readonly state: Stream.Stream<ConnectionState> }
>()("pico/ui-desktop/Daemon") {
  static readonly layer = (launch: Launch, origin: string) =>
    Layer.effect(
      Daemon,
      Effect.gen(function* () {
        const state = yield* SubscriptionRef.make<ConnectionState>({ _tag: "Connecting" });
        const disconnected = (reason: string) =>
          SubscriptionRef.set(state, { _tag: "Disconnected", reason });
        if (launch._tag === "NoHome") {
          yield* disconnected(launch.problem);
          return Daemon.of({ state: SubscriptionRef.changes(state) });
        }
        const attempt = Effect.gen(function* () {
          const endpoint = yield* readEndpoint(launch.serverDir, origin);
          const closed = yield* Deferred.make<string>();
          yield* connectWith(browserTransport(closed), endpoint);
          yield* SubscriptionRef.set(state, { _tag: "Connected", port: endpoint.port });
          return new Disconnected({ detail: yield* Deferred.await(closed) }).message;
        }).pipe(
          Effect.scoped,
          Effect.catchTag("NotRunning", (error) => Effect.succeed(error.message)),
        );
        yield* attempt.pipe(
          Effect.flatMap(disconnected),
          Effect.andThen(Effect.sleep(retryAfter)),
          Effect.forever,
          Effect.forkScoped,
        );
        return Daemon.of({ state: SubscriptionRef.changes(state) });
      }),
    );
}
