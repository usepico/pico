import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { tempDir } from "@usepico/kernel/testing";
import { boot, booted, pair, pairClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { until } from "../test/time.ts";

const { noise } = ProbeApi.actions;

describe("a connection behind a ticket", { timeout: 60_000 }, () => {
  it.effect(
    "carries an answer of 28 MiB, over the 16 MiB that Bun's websocket server takes and buffers by default, whole",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const phone = yield* pairClient(pico, yield* pico.link);
        const large = yield* phone.call(noise.name, { bytes: 28 * 1024 * 1024 });
        yield* until(() => pico.probe.texts.length === 1);
        expect(large._tag === "Success" && large.output === pico.probe.texts[0]).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a message of 17 MiB that does not compress, over the 16 MiB that Bun's websocket server takes by default, and sends it back",
    () =>
      Effect.gen(function* () {
        // Takes any size, so that only pico/devices's own limit is under test.
        const echoing = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: (request, bun) => (bun.upgrade(request) ? undefined : new Response("no")),
              websocket: {
                maxPayloadLength: 128 * 1024 * 1024,
                backpressureLimit: 256 * 1024 * 1024,
                message: (ws, message) => void ws.send(message),
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const echo = Plugin.define(ServerApi, {
          setup: () =>
            Effect.succeed({
              ticket: { run: () => Effect.succeed({ url: `ws://127.0.0.1:${echoing.port}` }) },
            }),
        });
        const pico = yield* boot(yield* tempDir, undefined, { server: echo });
        const { socket } = yield* pair(pico, yield* pico.link);
        const { pull } = yield* socket.reader;
        const { write } = yield* socket.writer;
        const bytes = new Uint8Array(17 * 1024 * 1024);
        for (let at = 0; at < bytes.length; at += 65_536)
          crypto.getRandomValues(bytes.subarray(at, at + 65_536));
        yield* write(bytes);
        const frames = yield* pull;
        expect(frames.length === 1 && Buffer.compare(frames[0] as Uint8Array, bytes) === 0).toBe(
          true,
        );
      }).pipe(Effect.scoped),
  );
});
