// Preloaded into a daemon: prints a line on stderr for each websocket and request the daemon starts.
const record = (kind: string, target: unknown) =>
  process.stderr.write(
    `outgoing ${kind} ${target instanceof Request ? target.url : String(target)}\n`,
  );

globalThis.WebSocket = new Proxy(WebSocket, {
  construct: (target, given: ConstructorParameters<typeof WebSocket>) => {
    record("websocket", given[0]);
    return new target(...given);
  },
});

globalThis.fetch = new Proxy(fetch, {
  apply: (target, self, given: Parameters<typeof fetch>) => {
    record("fetch", given[0]);
    return Reflect.apply(target, self, given);
  },
});
