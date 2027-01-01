# @usepico/ui-mobile

The iPhone app for pico. It keeps a list of your computers, called hosts, pairs with each one through a relay, and shows the page each pico built for the phone: a stack of pages, one for each tab.

<img src="docs/page.png" width="390" alt="A conversation page at a phone's size: a back button, the session title with the host's name, a question and a reply">

The picture is that page in a browser window the size of a phone. It leaves out the parts iOS draws around it, such as the status bar, and the app's bar of hosts.

`bun run mobile -- [--home <dir>] [--simulator <udid>]` runs the app in a simulator. It finds the pico home as `usepico` does.

## How it behaves

- A tab opens as a page on top of the stack. Back returns. The session list is always at the bottom.
- The bar under the session list shows the host, and its sheet lists the hosts. A swipe along the bar switches host.
- Removing a host leaves 6 seconds for Undo. It does not unpair the phone on the host.
- Each host keeps the page it shows and the one before it. A new page that does not say it started within 10 seconds is refused, and the page before it comes back.

[Pages and updates](docs/pages-and-updates.md), [the bar and the sheet](docs/the-bar.md) and [run it](docs/run-it.md) have the rest.

## Watch out

- Only the app's own page pairs. A `usepico://` link fills in its form and nothing more.
- At most 3 host web views are alive at once: [Hosts](docs/hosts.md).
- A host's page cannot use the camera, the microphone or the motion sensors: [What a page can do](docs/what-a-page-can-do.md).
