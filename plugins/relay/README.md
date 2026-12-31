# @usepico/relay

Lets a paired device reach this pico through a relay, a server that passes encrypted bytes and cannot read them. It is off until you turn it on and give it the relay's address.

Asking [devices](../devices/README.md) for a pairing link, first with no address saved, then with one:

```
ask for a link, no address saved
  → fails: no route reaches this pico: run `usepico pair --relay wss://relay.example` to turn on pico/relay and …
save the address ws://127.0.0.1:9, ask again
  → the link has a Relay route through ws://127.0.0.1:9
```

## How it behaves

- It is off unless `[plugins."@usepico/relay"]` in `pico.toml` has `enabled = true`. It connects to nothing until `pico/relay/url` is saved too.
- A new address takes effect at once. The connections of the old one drop, the devices' too.
- While it has an address it adds a route to the link. Without one it adds none, and `offer` fails unless another transport plugin offers a route.
- For each connection it asks devices for a ticket, a one-use address on this machine, and passes the device's bytes to it without reading them. It holds no host key and no device.

## Watch out

- `route-secret.json` in the plugin's data directory holds the secret that gives the server id the relay knows this pico by.
- Losing `route-secret.json` gives a new server id, so that paired devices no longer find this pico through the relay until they pair again.
