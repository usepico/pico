# @usepico/relay-ui

Adds a Phones page to the desktop window where you pair a phone with this pico by a QR code, see the paired phones, and remove one. Open it from the + of a tab bar, in the New tab box.

![The Phones page with a QR code, its expiry and two paired phones](docs/phones.png)

The QR code and the phones in the picture are made up. A real code lets anyone pair a phone.

## How it behaves

- Pairing goes through a relay, a server outside your machine that carries the phone's connection. `pico/relay/url` in Settings is its address, and `pico/relay` has to be on.
- New code makes a QR code and a link, and says when they expire. Copy link copies the link for the phone.
- A code pairs one phone. The page drops it when a phone pairs, when you revoke a phone, or when pico may have restarted.
- Revoke asks first, then cuts the phone off at once. It needs a new code to pair again.
- While `pico/relay` is off, the page shows the `pico.toml` lines that turn it on and says to set `pico/relay/url`. It checks this at each list of phones it receives.

## Watch out

- A link that anything else makes, such as another window or a script, voids the code the page shows, and the page cannot tell.
- Whoever has the link can pair a phone. Replacing the page means keeping the link out of the page text, logs and stored data: see [Replace the Phones page](docs/replace-the-phones-page.md).
