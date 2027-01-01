# @usepico/relay-service

Forwards encrypted messages between phones and the pico daemon they are paired with, as a Cloudflare Worker with one Durable Object per server id, or as a local server in Bun.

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
  const phone = new WebSocket(
    relayUrl(url, serverIdOf(routeSecret), { role: "client", connectionId }),
  );
  yield* Effect.sleep("100 millis");
  phone.close();
  yield* Effect.sleep("100 millis");
});
```

```
{"type":"sync","connectionIds":[]}
{"type":"connected","connectionId":"phone"}
{"type":"disconnected","connectionId":"phone"}
```

`serve` is `@usepico/relay-service/local`, for tests. To run the real Worker runtime here, use `WRANGLER_SEND_METRICS=false wrangler dev` in this package's directory.

## How it behaves

- The relay forwards each message between a client and its server end, the socket the daemon opens for that client, with the same connection id.
- The relay does not check whether a message is encrypted. It cannot read one that [device-channel](../device-channel/README.md) encrypted.
- A client that connects before its server end has its messages held: 200 messages or 64 KiB in total for each waiting client, and 1 MiB for all waiting clients of a daemon.
- Past those limits, or over 32 MiB in one message, the relay closes it with 1009.
- A new control socket, or a server end with the same connection id, replaces the old one, which the relay closes with 1008.
- 1012 closes a client when its server end left, or when the relay restarted before the server end connected.
- 1011 closes the control socket when a client has waited 15 seconds for its server end and none arrived.
- A port of pico2's relay worker, partly derived from Paseo (LICENSE).

## Watch out

- `wrangler.toml` sets no observability: whether the relay keeps logs is decided when it is deployed.
