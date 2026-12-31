# @usepico/relay

Lets a paired device reach this pico through a relay, a server that passes encrypted bytes and cannot read them. It is off until you turn it on and give it the relay's address.

Without an address no device has a route. After saving one, the link `pico/devices/offer` makes holds it:

```
offer with no address → fails: no route reaches this pico: run `usepico pair --relay wss://relay.example` to turn on pico/relay and …
save pico/relay/url "ws://127.0.0.1:9", then offer → routes in the link: [{"_tag":"Relay","relay":"ws://127.0.0.1:9","serverId":"…"}]
route-secret.json: keys routeSecret; mode 600
```

## How it behaves

- It is off unless `[plugins."@usepico/relay"]` in `pico.toml` has `enabled = true`. It connects to nothing until `pico/relay/url` is saved too.
- A new address takes effect at once. The connections of the old one drop, the devices' too.
- It adds its route to the `routes` of [devices](../devices/README.md) while it has an address, and passes each device's bytes to a ticket of devices without reading them. It holds no host key and no device.

## Watch out

- Losing `route-secret.json` gives a new server id, so that paired devices no longer find this pico through the relay until they pair again.
