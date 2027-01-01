# @usepico/relay-channel

The addresses and messages that a pico daemon, a client and `@usepico/relay-service` share to meet through a relay. A port of pico2's relay package (LICENSE).

A daemon and a client work out where to meet from one secret, a made-up one here. In the output, `…` stands for the random connection id, which differs on every run:

```ts
const routeSecret = new Uint8Array(32).fill(7);
const serverId = serverIdOf(routeSecret);
console.log(serverId);
console.log(serverDial({ relay: "wss://relay.example", routeSecret }).url);
console.log(clientUrl("wss://relay.example", serverId));
```

```
Bt--6dRx8nJRHfDA9dsWr7yTwyw-g4c1tGDgRb_B8Ic
wss://relay.example/ws?serverId=Bt--6dRx8nJRHfDA9dsWr7yTwyw-g4c1tGDgRb_B8Ic&role=server
wss://relay.example/ws?serverId=Bt--6dRx8nJRHfDA9dsWr7yTwyw-g4c1tGDgRb_B8Ic&role=client&connectionId=…
```

## How it behaves

- The server id derives from the route secret. `serverDial` gives the daemon's address, with the route secret in an `Authorization` header. `clientUrl` gives a client's, with a new connection id.
- The control messages tell the daemon which connections exist. `maxMessageBytes` is the largest message a relay takes.

## Watch out

- Keep the route secret on the daemon. A client needs only the server id, which reveals nothing of the secret.
- The relay sees who connects to which server, when, and how long each message is.
