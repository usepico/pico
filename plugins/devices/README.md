# @usepico/devices

Pairs devices with this pico and lets a paired device call its actions over an encrypted channel that the transport carrying it cannot read.

Owns: the terms host, device and offer; the host key and host id (`identity.json` in its data directory), the paired devices (`devices.db`), the pairing link `usepico://pair?offer=…` and the name a host gives itself when a device pairs; the hook `routes`; and a loopback listener that opens one connection per ticket.

Rules for other plugins:

- A transport plugin, such as pico/relay, does not touch the host key or a device. It adds its route through `routes`, asks `ticket` for each connection a device makes, and passes the device's bytes to the ticket's websocket and back without reading them.
- The ticket's websocket ends with code 1000 when pico/devices means to end the connection, as for a rejected or revoked device, and with no close frame when it gave the connection's place to a newer one. Close the transport's side the same way.
- A paired device can call every action, as a client on this machine can, and so run commands and read files until it is revoked. Neither pico/devices nor pico/server hands it the token in `server.json`, but it can read that file like any other. An answer that must not leave this machine does not belong in an action.
- Losing `identity.json` unpairs every device and gives the pico a new host id. The key pair is written once, so a restart keeps it.
