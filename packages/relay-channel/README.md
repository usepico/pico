# @usepico/relay-channel

Joins a phone and a pico daemon through a relay with an end-to-end encrypted, compressed websocket that the relay can carry but not read; a port of pico2's relay package, partly derived from Paseo (LICENSE).

Owns: the client end (`connect`) and the server end (`accept`), the frames they authenticate with, how a server id derives from a route secret, and the URLs, ids and control messages both ends use with `@usepico/relay-service`.

Rules for other plugins:

- Keep the route secret and the key pair on the daemon. A phone needs only the server id and the public key.
- `accept` proves nothing about the client: anyone with the public key gets that far. Check `auth`, then call `admit` or `reject`.
- The relay still sees who connects to which server, when, and how long each message is after compression.
- A record holds one message, up to 64 MiB, and the relay takes records up to 32 MiB. A write over either fails and leaves the channel open.
- Import `./noise` and `./records` only in tests of this package.
- The relay can end a channel at any point with any close code, so a close never proves that the last message arrived.
