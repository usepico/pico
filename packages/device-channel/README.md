# @usepico/device-channel

Joins a client and a pico daemon over any websocket with an end-to-end encrypted, compressed channel that whatever carries the websocket can forward but not read. A port of pico2's relay package, partly derived from Paseo (LICENSE).

A phone pairs with a daemon through a relay on this machine and sends a message the relay cannot read. `serve` and `serverDial` come from [relay-service](../relay-service/README.md) and [relay-channel](../relay-channel/README.md):

```ts
Effect.gen(function* () {
  const { url } = yield* serve();
  const keyPair = generateNoiseKeyPair();
  const routeSecret = new Uint8Array(32).fill(7);
  const connectionId = ConnectionId.make("phone");
  const dial = serverDial({ relay: url, routeSecret }, connectionId);

  const daemon = Effect.gen(function* () {
    const websocket = yield* Effect.acquireRelease(
      Effect.sync(() => new WebSocket(dial.url, { headers: dial.headers })),
      (ws) => Effect.sync(() => ws.close()),
    );
    const { auth, admit, reject } = yield* accept({ websocket, keyPair });
    console.log("daemon got", JSON.stringify(auth));
    if (auth._tag !== "Pair" || auth.secret !== "s") return yield* reject("unknown");
    const paired = { _tag: "Paired", deviceId: "d1", token: "t", hostName: "Ada's Mac" } as const;
    const socket = yield* admit(paired);
    const { pull } = yield* socket.reader;
    console.log("daemon read", String((yield* pull)[0]));
  });
  const client = Effect.gen(function* () {
    const { socket, reply } = yield* connect({
      url: relayUrl(url, serverIdOf(routeSecret), { role: "client", connectionId }),
      hostKey: keyPair.publicKey,
      auth: { _tag: "Pair", secret: "s", deviceName: "phone" },
    });
    console.log("client got", JSON.stringify(reply));
    yield* (yield* socket.writer).write("hello");
  });
  yield* Effect.all([daemon, client], { concurrency: 2 });
});
```

```
daemon got {"_tag":"Pair","secret":"s","deviceName":"phone"}
client got {"_tag":"Paired","deviceId":"d1","token":"t","hostName":"Ada's Mac"}
daemon read hello
```

## How it behaves

- `connect` fails with `HandshakeFailed`, `HandshakeTimeout`, `AuthRejected` or `WebSocketNotOpened`.

## Watch out

- Keep the key pair on the daemon. A client needs only the host's public key.
- `accept` proves nothing about the client. Check `auth`, then `admit` or `reject`, as the example does.
- Register your own close for the websocket in the step that creates it.
- Whatever carries the websocket sees who connects to it, when, and how long each message is after compression.
- The carrier can end a channel at any point with any close code, so a close never proves that the last message arrived.
- Import `./noise` and `./records` only in tests of this package.
