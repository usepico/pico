import * as Effect from "effect/Effect";

// Stands in for a relay that forwards nothing: it takes every websocket, records what is sent on it,
// and closes it at once when told to.
export const scriptedRelay = Effect.gen(function* () {
  const messages: Array<string> = [];
  const extensions: Array<string | null> = [];
  let dials = 0;
  let farewell: { readonly code: number; readonly reason: string } | undefined;
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request, bun) => {
          extensions.push(request.headers.get("sec-websocket-extensions"));
          return bun.upgrade(request) ? undefined : new Response("", { status: 426 });
        },
        websocket: {
          open: (ws) => {
            dials++;
            if (farewell !== undefined) ws.close(farewell.code, farewell.reason);
          },
          message: (_ws, message) => {
            messages.push(String(message));
          },
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  return {
    url: `ws://127.0.0.1:${server.port}`,
    messages,
    // What each websocket offered, such as permessage-deflate.
    extensions,
    dials: () => dials,
    hangUp: (code: number, reason: string) => {
      farewell = { code, reason };
    },
  };
});
