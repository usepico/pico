# @usepico/device-channel

Joins a client and a pico daemon over any websocket with an end-to-end encrypted, compressed channel that whatever carries the websocket can forward but not read; a port of pico2's relay package, partly derived from Paseo (LICENSE).

Owns: the client end (`connect`) and the host end (`accept`), the frames they authenticate with, the reply to a pairing, which carries the host's name, the host id (`hostIdOf`, the SHA-256 of the host's public key as 64 lowercase hex characters, which the Noise prologue binds), and the errors of a failed connect.

Rules for other plugins:

- Keep the key pair on the daemon. A client needs only the host's public key, and `connect` fails at the handshake when the host holds another key.
- `accept` proves nothing about the client: anyone with the public key gets that far. Check `auth`, then call `admit` or `reject`.
- Register your own close for a websocket you create, in the same step that creates it. `accept` closes it with 1000 only once it has started reading, and closing twice is harmless.
- `accept` waits for the websocket to open for at most 10 seconds, inside the 15 second handshake deadline. Hand over an already open websocket on a new fiber, in the turn that saw it open, so that the client's first frame is not read elsewhere or lost.
- Whatever carries the websocket sees who connects to it, when, and how long each message is after compression.
- A record holds one message, up to 64 MiB, and the websocket carries records up to `maxRecordBytes` (32 MiB). A write over either fails and leaves the channel open.
- The carrier can end a channel at any point with any close code, so a close never proves that the last message arrived.
- Import `./noise` and `./records` only in tests of this package.
