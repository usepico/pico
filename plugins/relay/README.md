# @usepico/relay

Lets a paired phone reach this machine's pico/server through a relay that cannot read the traffic, once it is turned on.

Owns: the setting `pico/relay/url`, the relay's address, with no default, which pico follows while it runs; the pairing link `usepico://pair?offer=…`; the terms offer and device; and in its data directory `identity.json`, the key and the route secret that phones know this pico by, and `relay.db`, the paired phones.

Rules for other plugins:

- It is off unless `[plugins."@usepico/relay"]` has `enabled = true`, and it connects to nothing until `pico/relay/url` is saved too. A new address drops the connections the old one held, the phones' too.
- A paired phone can call every action, as a client on this machine can, and so run commands and read files until it is revoked. Neither pico/relay nor pico/server hands it the token in `server.json`, but it can read that file like any other. An answer that must not leave this machine does not belong in an action.
- Losing `identity.json` unpairs every phone.
