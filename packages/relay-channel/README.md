# @usepico/relay-channel

The addresses and messages that a pico daemon, a client and `@usepico/relay-service` share to meet through a relay; a port of pico2's relay package (LICENSE).

Owns: the server id that derives from a route secret, connection ids, the relay URLs for a control, server and client connection, the Authorization header that carries the route secret, the control messages, and `maxMessageBytes`, the largest message a relay takes.

Rules for other plugins:

- Keep the route secret on the daemon. A client needs only the server id, which reveals nothing of the secret.
- A relay takes messages up to `maxMessageBytes`. The channel of `@usepico/device-channel` sends records up to its `maxRecordBytes`, so keep the first at least the second.
- The relay sees who connects to which server, when, and how long each message is.
