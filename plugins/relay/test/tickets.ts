import * as Effect from "effect/Effect";

// The frames of every websocket this process opens to a pico/devices ticket from now on until the scope
// closes, those it sends and those it gets.
export const tappingTickets = Effect.gen(function* () {
  const frames: Array<string> = [];
  const { WebSocket: socket } = globalThis;
  const latin1 = (data: unknown) =>
    typeof data === "string" ? data : Buffer.from(data as Uint8Array).toString("latin1");
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      globalThis.WebSocket = new Proxy(socket, {
        construct: (target, given: ConstructorParameters<typeof socket>) => {
          const websocket = new target(...given);
          if (String(given[0]).includes("/channel?ticket=")) {
            websocket.addEventListener("message", (event) => frames.push(latin1(event.data)));
            const send = websocket.send.bind(websocket);
            websocket.send = (data) => {
              frames.push(latin1(data));
              send(data);
            };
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
  return frames;
});
