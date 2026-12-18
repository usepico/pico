# @usepico/server

Serves the kernel's actions to clients over a WebSocket on 127.0.0.1 that only a client with the token may open, and writes the port and token to `server.json`.

Owns: `server.json` and `last-endpoint.json` in its data directory, and the client protocol with its `protocolVersion`.
