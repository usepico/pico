# @usepico/ui-desktop

The desktop app for pico. It connects to a running pico and shows what each plugin offers as tabs. The window holds the tabs in Spaces, and a Space is a sidebar and Panels that hold the tabs.

![The window with two sessions open side by side, numbered 1 to 4](docs/window.png)

1 is the strip of Spaces, 2 the sidebar, 3 a Panel and 4 a tab in the other Panel.

`bun run desktop` opens it on a pico home, the folder where pico keeps its data. `usepico` finds the home: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.

## How it behaves

- The + in the strip makes a blank Space. A chevron beside it lists Blank and the layout each plugin offers.
- A tab or a Space you close comes back with Command+Shift+T until the window closes.
- The window keeps each home's layout on the device, and its size and position once for all homes.
- While the window is not connected to pico, a line at the end of the strip says so after a second. The end of the strip also shows the plugins' bar buttons.

[Spaces and Panels](docs/spaces-and-panels.md) has the rules for placing and sizing, and [what the window keeps](docs/what-is-kept.md) says where each kept thing lives.

## Watch out

- The window listens for no key press. `pico/keys-ui` turns keys into commands, so with it off Command+W closes nothing: [Keys and the menu](docs/keys-and-menu.md).
- The window runs the page that pico built at its start. When pico has another page, the window opens that one in its place.
- A theme plugin restyles the window through tokens, named colors and sizes: [The look](docs/look.md).
- What the main process allows a page to do: [The page and the main process](docs/page-and-main-process.md).
