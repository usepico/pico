import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { connect, readDaemonFile } from "@pico/protocol";

const [home = "", label = ""] = process.argv.slice(2);

BunRuntime.runMain(
  Effect.gen(function* () {
    const client = yield* connect(yield* readDaemonFile(home));
    yield* Stream.runForEach(
      client.Subscribe({ action: "probe_ticks", input: { label } }),
      (tick) => (tick === 0 ? Console.log("subscribed") : Effect.void),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(BunFileSystem.layer, BunPath.layer))),
);
