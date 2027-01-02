import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Plugin } from "@usepico/kernel-api";
import { DevicesApi } from "@usepico/devices/api";

// A pico/devices of the test's own, whose tickets lead to a websocket server the test speaks on. It opens
// the websocket once the gate does.
export const fakeDevices = Effect.gen(function* () {
  const opening = Promise.withResolvers<void>();
  const events: Array<string> = [];
  const sockets: Array<Bun.ServerWebSocket<unknown>> = [];
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request, bun) => {
          await opening.promise;
          return bun.upgrade(request) ? undefined : new Response("", { status: 426 });
        },
        websocket: {
          open: (ws) => {
            sockets.push(ws);
          },
          message: (_ws, message) => {
            events.push(`message ${String(message)}`);
          },
          close: (_ws, code) => {
            events.push(`close ${code}`);
          },
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  const definition = Plugin.define(DevicesApi, {
    setup: () =>
      Effect.succeed({
        offer: { run: () => Effect.die("the fake offers no link") },
        host: { run: () => Effect.die("the fake says nothing of the host") },
        devices: { run: () => Effect.succeed([]) },
        watch: { run: () => Effect.succeed(Stream.empty) },
        revoke: { run: () => Effect.succeed(null) },
        ticket: { run: () => Effect.succeed({ url: `ws://127.0.0.1:${server.port}/channel` }) },
      }),
  });
  return {
    definition,
    // What the fake got on its websocket: "message <text>" and "close <code>".
    events,
    socket: () => sockets[0],
    open: Effect.sync(() => opening.resolve()),
  };
});
