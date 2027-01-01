# @usepico/relay-ui

Shows a page in the desktop window where you pair a phone with this pico by a QR code, and where you list the paired phones and remove one.

![The Phones page while pico/relay is off, with the lines that turn it on](docs/phones.png)

The picture shows the page while `pico/relay` is off, since a real code lets anyone pair a phone.

The page then shows the `pico.toml` lines that turn the relay on, and says to set `pico/relay/url`. With the relay on, it shows "Pair a phone" above "Paired phones".

## How it behaves

- New code makes a QR code and a link, and says when it expires. Copy link copies the link for the phone.
- A code pairs one phone. The page drops it when a phone pairs, when you revoke a phone, or when pico may have restarted.
- Revoke asks first, then cuts the phone off at once. It needs a new code to pair again.
- The page checks that the relay is on at each list of phones it receives.

## Watch out

- A link that anything else makes, such as another window or a script, voids the code the page shows, and the page cannot tell.
- Whoever has the link can pair a phone. Replacing the page means keeping the link out of the page text, logs and stored data: see [Replace the Phones page](docs/replace-the-phones-page.md).
