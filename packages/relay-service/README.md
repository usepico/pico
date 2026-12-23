# @usepico/relay-service

Forwards encrypted messages between phones and the pico daemon they are paired with, as a Cloudflare Worker with one Durable Object per server id, or as a local server in Bun; a port of pico2's relay worker, partly derived from Paseo (LICENSE).

Owns: which websocket gets which message, how much waits for a server end that has not arrived, and the close codes: 1008 replaced, 1009 too much or too large, 1011 the server end stopped answering, 1012 the server end left.

Rules for other plugins:

- Run it locally with `serve` from `./local` in a test, or with `WRANGLER_SEND_METRICS=false wrangler dev` in this directory for the real runtime.
- `wrangler.toml` sets no observability: whether the relay keeps logs is decided when it is deployed.
