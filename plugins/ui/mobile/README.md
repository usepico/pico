# @usepico/ui-mobile

The iPhone app for pico. It keeps a list of your computers, called hosts, pairs with each through a relay (a server between phone and computer), and shows the page each pico built for the phone.

<img src="docs/page.png" width="390" alt="A conversation page at a phone's size: the host's icon beside its name under the title, a question, a folded line of work, and a reply">

The picture is the page at a phone's size, without the iOS status bar. Its font is that of the machine that took it, and the time under the reply is left out.

`bun run mobile -- [--home <dir>] [--simulator <udid>] [--background]` runs the app in a simulator, on the pico home `usepico` finds.

## How it behaves

- A tab opens as a page on top of a stack. The session list is always at the bottom.
- The bar of hosts sits at the bottom of each host's root page. Tap the current host or the +N button for the sheet of hosts. Tap another host's icon, or swipe along the bar, to switch.
- Removing a host leaves 6 seconds for Undo, for the last removal only.
- A new page has 10 seconds, while its host is in front, to say that it started. Otherwise the app goes back to the page before it, or to its own loading page when there is none.

[Pages and updates](docs/pages-and-updates.md), [the bar, the sheet, counts](docs/the-bar.md) and [run it](docs/run-it.md) have the rest.

## Watch out

- Only the app's own page pairs. A `usepico://` link fills in its form and nothing more.
- Each host's page runs in its own web view, and at most 3 of these are alive at once: [Hosts](docs/hosts.md).
- A host's page cannot use the camera, the microphone or the motion sensors: [What a page can do](docs/what-a-page-can-do.md).
