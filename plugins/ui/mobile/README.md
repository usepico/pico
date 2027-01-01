# @usepico/ui-mobile

The iPhone app for pico. It keeps a list of your computers, called hosts, pairs with each through a relay (a server between phone and computer), and shows the page each pico built for the phone.

<img src="docs/page.png" width="390" alt="A conversation page at a phone's size: the host's icon beside its name under the title, a question, a tool row and a reply">

The picture is the page at a phone's size, without the iOS status bar. Its font is that of the machine that took it, and the time under the reply is left out.

`bun run mobile -- [--home <dir>] [--simulator <udid>]` runs the app in a simulator, on the pico home `usepico` finds.

## How it behaves

- A tab opens as a page on top of a stack. Back returns. The session list is always at the bottom.
- A bar of hosts sits at the bottom of each host's root page. Tap it for the sheet that lists the hosts, or swipe along it to switch host.
- Removing a host leaves 6 seconds for Undo, for the last removal only. It does not unpair the phone on the host.
- Each host keeps the page it shows and the one before it. A new page that does not say it started within 10 seconds, with its host in front, is refused, and the page before it comes back.

[Pages and updates](docs/pages-and-updates.md), [the bar and the sheet](docs/the-bar.md) and [run it](docs/run-it.md) have the rest.

## Watch out

- Only the app's own page pairs. A `usepico://` link fills in its form and nothing more.
- Each host's page runs in its own web view, and at most 3 of these are alive at once: [Hosts](docs/hosts.md).
- A host's page cannot use the camera, the microphone or the motion sensors: [What a page can do](docs/what-a-page-can-do.md).
