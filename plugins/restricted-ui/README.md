# @usepico/restricted-ui

When pico runs restricted, adds a Restricted button to the end of the desktop window's top bar. Its card says why the normal start failed and how to get back.

![The Restricted button and its card, with the failure of the normal start and the buttons Copy details, Restart pico and Ask pico to fix it](docs/card.png)

## How it behaves

- The card opens by itself the first time a window sees a restricted start. Closing it keeps the button.
- A reload, a second window or a reopened window of the same start leaves it closed. Another restricted start opens it again.
- Restart pico does what `usepico restart` does. When pico.toml would still be refused, the card shows the refusal and pico keeps running. When the restart goes through, the button and the card leave once pico is back, without reopening the window.
- Ask pico to fix it starts a session in no workspace and sends the failures as its first message. Pressing it again shows that session.
- With no model chosen on this device, nothing is sent: the text waits in the new session's message field, and the card says so.

## Watch out

- It is off by default and pico turns it on in a restricted start. Switched on in a normal start, it draws nothing.
- The phone app has no top bar, and a restricted pico has no relay, so the phone shows nothing.
- To draw the same card elsewhere, import `card`, `askText` and `copiedText` from `@usepico/restricted-ui/view`, and `StartWith` with its layer `startWith` from `@usepico/composer-ui/start`.
