import * as Effect from "effect/Effect";

// The websockets this process dials for phones from now on until the scope closes, and the most of them
// that were connecting, open or closing at once.
export const countingDials = Effect.gen(function* () {
  const dialed: Array<WebSocket> = [];
  let most = 0;
  const { WebSocket: socket } = globalThis;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      globalThis.WebSocket = new Proxy(socket, {
        construct: (target, given: ConstructorParameters<typeof socket>) => {
          const websocket = new target(...given);
          const { searchParams } = new URL(String(given[0]));
          if (searchParams.get("role") === "server" && searchParams.has("connectionId")) {
            dialed.push(websocket);
            const held = dialed.filter(({ readyState }) => readyState !== socket.CLOSED);
            most = Math.max(most, held.length);
          }
          return websocket;
        },
      });
    }),
    () =>
      Effect.sync(() => {
        globalThis.WebSocket = socket;
      }),
  );
  return { most: () => most };
});
