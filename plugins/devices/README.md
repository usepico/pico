# @usepico/devices

Pairs your phone or another computer with this pico, so it can call this pico's actions over an encrypted channel. The transport that carries the channel cannot read it.

Pairing a phone, then revoking it:

```
pico offers a link        →  usepico://pair?offer=… (valid for 10 minutes)
the phone pairs with it   →  paired: phone
you revoke the phone      →  paired: none
the phone connects again  →  refused: revoked
```

## How it behaves

- `pico/devices/offer` makes a link for one device. A new link replaces the last, and a restart of pico voids it.
- `pico/devices/host` answers `{ hostId, hostName }` with no link and with no transport. A client uses `hostId` to tell whether two routes lead to the same pico.
- Revoking ends the device's connections and keeps it out. The phone needs a new link to pair again.
- A transport plugin such as [relay](../relay/README.md) carries the connection. Without one, `offer` fails. [Pairing and transports](docs/pairing.md) has the terms and the rules for such a plugin.
- A device shows this pico as the computer's name. A pico home other than `~/.pico-next` adds `/` and its folder name, such as `name/pico-dev`.

## Watch out

- A paired device can call every action, as a client on this machine can, and so run commands and read files until it is revoked.
- Neither pico/devices nor pico/server hands it the token in `server.json`, but it can read that file like any other.
- An answer that must not leave this machine does not belong in an action.
- Losing `identity.json` unpairs every device and gives the pico a new host id. The key pair is written once, so a restart keeps it.
