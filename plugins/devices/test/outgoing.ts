import * as Effect from "effect/Effect";

const describe = (target: unknown) =>
  target instanceof Request ? target.url : typeof target === "string" ? target : String(target);

// Every websocket and request this process starts while effect runs.
export const recordingConnections = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  const opened: Array<string> = [];
  const { WebSocket: socket, fetch } = globalThis;
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      globalThis.WebSocket = new Proxy(socket, {
        construct: (target, given: ConstructorParameters<typeof socket>) => {
          opened.push(`WebSocket ${describe(given[0])}`);
          return new target(...given);
        },
      });
      globalThis.fetch = Object.assign(
        (...given: Parameters<typeof fetch>) => {
          opened.push(`fetch ${describe(given[0])}`);
          return fetch(...given);
        },
        { preconnect: fetch.preconnect },
      );
    }),
    () => Effect.as(effect, opened),
    () =>
      Effect.sync(() => {
        globalThis.WebSocket = socket;
        globalThis.fetch = fetch;
      }),
  );
};
