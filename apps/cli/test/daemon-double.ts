import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { type Call, PicoRpcs } from "@pico/protocol";

type Outcome = typeof Call.successSchema.Type;

// A daemon in the test's own process. It speaks the given protocol version, answers every Call with
// the given answer, and counts the connections it accepts. With dropsAfterCall it closes the
// connection 100 ms after it answers a Call.
export const daemonDouble = (
  home: string,
  options: {
    readonly version?: number;
    readonly answer?: Effect.Effect<Outcome>;
    readonly dropsAfterCall?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const version = options.version ?? 2;
    const answer = options.answer ?? Effect.succeed({ _tag: "Success", output: null });
    const dropped = yield* Deferred.make<void>();
    let connections = 0;
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
    });
    const served = yield* Layer.build(
      Layer.merge(
        PicoRpcs.toLayer({
          Initialize: () => Effect.succeed({ protocolVersion: version }),
          Call: () =>
            options.dropsAfterCall === true
              ? Effect.tap(answer, () =>
                  Effect.forkDetach(
                    Effect.delay(Deferred.succeed(dropped, undefined), "100 millis"),
                  ),
                )
              : answer,
          Subscribe: () => Stream.empty,
        }),
        RpcSerialization.layerNdjson,
      ),
    );
    yield* server.serve(
      Effect.suspend(() => {
        connections += 1;
        return Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served);
      }).pipe(
        Effect.flatten,
        Effect.raceFirst(Effect.andThen(Deferred.await(dropped), Effect.interrupt)),
        Effect.interruptible,
      ),
    );
    const { address } = server;
    const port = address._tag === "UnixPathAddress" ? 0 : address.port;
    yield* Effect.promise(() =>
      Bun.write(
        `${home}/state/daemon.json`,
        `{"pid":4242,"port":${port},"token":"a-token-of-the-double","protocolVersion":${version}}`,
      ),
    );
    return { port, connections: Effect.sync(() => connections) };
  });

export const brokenAnswer = Effect.die(new Error("the daemon double broke"));
