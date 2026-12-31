# @usepico/server

Lets the windows and phones you use reach this pico's actions over a WebSocket on this machine. A client opens it with the token in `server.json`, or with a one-use ticket.

A client reads `server.json`, connects and calls an action (an excerpt of a client's code). A request without the token is refused:

```ts
Effect.gen(function* () {
  const endpoint = yield* readEndpoint(serverDir);
  const client = yield* connect(endpoint);
  return yield* client.call("acme/echo/say", { text: "hi" });
});
```

```
client.call("acme/echo/say", { text: "hi" })
  → {"_tag":"Success","output":{"text":"hi"}}
GET /rpc without the token
  → 401
```

## How it behaves

- It listens on `127.0.0.1`, on the port of the last start when that is free. The token stays the same across restarts, kept in `last-endpoint.json`.
- `server.json` holds the port and the token, and only its owner may read it. pico removes it when it stops.
- A crash or a kill can leave `server.json` behind. The token in it is then still the token of the next start.
- `pico/server/ticket` answers a URL that opens one connection without the token, within 10 seconds. [devices](../devices/README.md) asks for one for each connection of a paired device.
- Clients use the library `@usepico/server/client`. Its protocol, `Initialize`, `Call` and `Subscribe`, is `ServerRpcs` in `@usepico/server/protocol`.

## Watch out

- Whoever holds the token or an unspent ticket can call actions, and so run commands and read files. `pico/settings/read-secret` refuses these clients.
