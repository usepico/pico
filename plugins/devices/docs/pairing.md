# Pairing and the plugins that carry it

## Terms

- The host is this pico. Its key pair is in `identity.json` in the plugin's data directory, and its host id is made from the public key. `pico/devices/host` answers the host id and the host name without making a link.
- A device is a phone or another computer that paired. Paired devices are in `devices.db` in the same directory.
- An offer is the link `usepico://pair?offer=…`. It holds the host's public key, a one-use secret and the routes. It holds no private key and not the token in `server.json`. `OfferLink` in `@usepico/devices/api` reads and writes it.
- A route says how a device reaches this pico, such as a relay's address.

## A transport plugin

A transport plugin, such as [pico/relay](../../relay/README.md), carries a device's bytes and does nothing else with them.

- It adds its route in an `extend` handler of the hook `pico/devices/routes` when it can carry a connection now. pico/relay adds none while it has no address. The link lists the routes in that order, and the device uses the first.
- For each connection a device makes, it calls `pico/devices/ticket` and passes the device's bytes to the websocket of the URL it gets, and the websocket's bytes back, unread. The description of `ticket` says how the websocket ends.
- It holds no host key and no device. Encryption, pairing and admission happen behind the ticket.

## The loopback listener

The first `ticket` call starts a listener on `127.0.0.1` that opens one connection for each ticket. A pico with no transport never opens it. At most 32 connections may be unfinished at once. A new one ends the oldest.
