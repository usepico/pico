# @usepico/relay

Carries a paired device's encrypted connection to this machine's pico through a relay that cannot read it, once it is turned on.

Owns: the setting `pico/relay/url`, the relay's address, with no default, which pico follows while it runs; and in its data directory `route-secret.json`, the secret that gives the server id the relay knows this pico by.

Rules for other plugins:

- It is off unless `[plugins."@usepico/relay"]` has `enabled = true`, and it connects to nothing until `pico/relay/url` is saved too. A new address drops the connections the old one held, the devices' too.
- It adds its route to pico/devices's `routes` while it has an address, and passes the bytes of each device's connection to a pico/devices ticket without reading them. It holds no host key and no device.
- Losing `route-secret.json` gives a new server id, so that paired devices no longer find this pico through the relay until they pair again.
