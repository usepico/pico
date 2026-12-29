import * as Effect from "effect/Effect";

// Records the first line of each connection, such as CONNECT api.anthropic.com:443, and refuses it.
export const recordingProxy = Effect.acquireRelease(
  Effect.sync(() => {
    const lines: Array<string> = [];
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data) {
          lines.push(new TextDecoder().decode(data).split("\r\n")[0] ?? "");
          socket.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        },
      },
    });
    return { server, lines };
  }),
  ({ server }) => Effect.sync(() => server.stop(true)),
).pipe(Effect.map(({ server, lines }) => ({ port: server.port, lines })));
