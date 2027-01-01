# Replace the Phones page

Another UI plugin can replace the Feature `pico/relay-ui/phones`. Follow these rules, because whoever has a pairing link can pair a phone.

## Keep the link secret

- Keep the link out of the text and attributes of the page, out of logs and out of the device database.
- The shipped page holds the link as a `Redacted` value and reads it only to draw the QR code and to copy it.

## Require this plugin

A daemon plugin whose UI plugin replaces `Phones` requires `RelayUiApi` from `@usepico/relay-ui/api`. Turning `pico/relay-ui` off then turns the daemon plugin off with it.
