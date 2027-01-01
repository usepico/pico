# @usepico/relay-service

Forwards encrypted messages between phones and the pico daemon they are paired with, as a Cloudflare Worker with one Durable Object per server id, or as a local server in Bun.

A port of pico2's relay worker, partly derived from Paseo (LICENSE).

A daemon opens a control socket, and the relay tells it which phones are connected:

```ts
Effect.gen(function* () {
  const { url } = yield* serve();
  const routeSecret = new Uint8Array(32).fill(7);
  const dial = serverDial({ relay: url, routeSecret });
  const control = new WebSocket(dial.url, { headers: dial.headers });
  control.onmessage = ({ data }) => console.log(data);
  yield* Effect.sleep("100 millis");
  const connectionId = ConnectionId.make("phone");
  new WebSocket(relayUrl(url, serverIdOf(routeSecret), { role: "client", connectionId }));
  yield* Effect.sleep("100 millis");
});
```

```
{"type":"sync","connectionIds":[]}
{"type":"connected","connectionId":"phone"}
```

## How it behaves

- The relay forwards each message between a client and the server end with the same connection id. It cannot read them: [device-channel](../device-channel/README.md) encrypts.
- A client that connects before its server end has its messages held, within limits. Over them, the relay closes it with 1009.
- It closes a socket with 1008 when a new connection replaces it, 1009 when too much is buffered or a message is too large, 1011 when the daemon's control socket stops answering, and 1012 when the server end left.

## Watch out

- `wrangler.toml` sets no observability: whether the relay keeps logs is decided when it is deployed.
