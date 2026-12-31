# @usepico/relay-ui

Shows a page in the desktop window that pairs a phone with this pico by a QR code, and lists the paired phones with a way to revoke each.

Owns: the Feature `pico/relay-ui/phones`.

Rules for other plugins:

- It is on while `pico/relay` is off, and then shows the lines of `pico.toml` that turn the relay on, and says to set `pico/relay/url` in pico's settings. It asks `pico/daemon/plugins` whether `pico/relay` is on at each list of phones that `pico/devices/watch` sends.
- A link that anything else makes voids the code the page shows, and the page cannot tell.
- A replacement of `Phones` keeps the pairing link out of the DOM's text and attributes, out of logs and out of the device database, because whoever has the link can pair.
- A daemon plugin whose UI plugin replaces `Phones` requires `RelayUiApi`.
