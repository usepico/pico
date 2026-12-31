import * as Effect from "effect/Effect";

interface Peer {
  readonly socket: Bun.ServerWebSocket<{ readonly id: string }>;
  // What pico sent on it as "message <text>", and how it ended as "close <code>".
  readonly events: Array<string>;
}

// Stands in for a relay that forwards nothing: it takes every websocket, records what is sent on it,
// and closes it at once when told to. It can also name a connection to pico, and speak on the websocket
// that pico then dials for it.
export const scriptedRelay = Effect.gen(function* () {
  const messages: Array<string> = [];
  const extensions: Array<string | null> = [];
  const peers = new Map<string, Peer>();
  const history = new Map<string, Array<string>>();
  let dials = 0;
  let farewell: { readonly code: number; readonly reason: string } | undefined;
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve<{ readonly id: string }>({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request, bun) => {
          extensions.push(request.headers.get("sec-websocket-extensions"));
          const { searchParams } = new URL(request.url);
          const id = searchParams.get("connectionId") ?? "control";
          return bun.upgrade(request, { data: { id } })
            ? undefined
            : new Response("", { status: 426 });
        },
        websocket: {
          open: (ws) => {
            dials++;
            const events = history.get(ws.data.id) ?? [];
            history.set(ws.data.id, events);
            peers.set(ws.data.id, { socket: ws, events });
            if (farewell !== undefined) ws.close(farewell.code, farewell.reason);
          },
          message: (ws, message) => {
            messages.push(String(message));
            history.get(ws.data.id)?.push(`message ${String(message)}`);
          },
          close: (ws, code) => {
            history.get(ws.data.id)?.push(`close ${code}`);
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
    // Tells pico on its control connection that a device connected, as the relay does.
    announce: (id: string) =>
      peers.get("control")?.socket.send(JSON.stringify({ type: "connected", connectionId: id })),
    // The websocket pico dialed for the connection, once it did.
    peer: (id: string) => peers.get(id),
  };
});
