# @usepico/server

Serves the kernel's actions to clients over a loopback WebSocket that only a client with the token or a one-use ticket may open, and writes the port and token to `server.json`.

Owns: `server.json` in its data directory, and the client protocol.
