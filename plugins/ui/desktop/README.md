# @usepico/ui-desktop

The desktop app for pico. It connects to a running pico and shows each plugin's pages in Spaces, which are layouts that hold a sidebar and Panels, and each Panel holds tabs.

![The window: the Spaces strip on top, the session list in the sidebar, and two Panels that each hold a tab](docs/window.png)

`bun run desktop` opens it on the pico home that `usepico` finds: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.

## How it behaves

- The + in the strip makes a blank Space. A chevron beside it lists Blank and the layout each plugin offers.
- A tab you close, or a Space, comes back with reopen until the window closes.
- The window keeps each home's layout on the device, and its size and position once for all homes.
- While the window is not connected to pico, a line at the end of the strip says so after a second. The end of the strip also shows the plugins' bar buttons.

[Spaces and Panels](docs/spaces-and-panels.md) has the rules for placing and sizing.

## Watch out

- The window binds no key. `pico/keys-ui` binds them, so with it off Command+W closes nothing: [Keys and the menu](docs/keys-and-menu.md).
- The window runs the page that pico built at its start. When pico has another page, the window opens that one in its place.
- A theme plugin restyles the window through tokens: [The look](docs/look.md).
- What the main process allows a page to do: [The page and the main process](docs/page-and-main-process.md).
