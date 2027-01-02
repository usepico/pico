# @usepico/ui-desktop

The desktop app for pico. It shows the screens of pico hosts in one window, as tabs you lay out side by side.

![The window with two sessions open side by side, numbered 1 to 4](docs/window.png)

1 is the strip of Spaces. A Space is one layout: a sidebar (2) and Panels (3), which hold tabs (4).

`bun run desktop` opens it on a pico home: `--home <dir>`, else `PICO_HOME`, else `~/.pico-next`.

## How it behaves

- The name at the start of the strip opens a menu of hosts. Control+1 to 9 (Alt+1 to 9 on Windows and Linux) show the nth host, and Control+0 (Alt+0) opens the menu.
- The + in the strip makes a blank Space, and a chevron lists the layouts plugins offer.
- A tab or a Space you close comes back with Command+Shift+T (Control+Shift+T elsewhere) until the window closes, while `pico/keys-ui` is on.
- The window keeps each home's layout, and its size and position once for all homes.
- A line at the end of the strip says when the window is not connected to pico.

[Hosts](docs/hosts.md) says how the list is kept and shown. [Spaces and Panels](docs/spaces-and-panels.md) has the rules for placing and sizing, and [what the window keeps](docs/what-is-kept.md) says where each kept thing lives.

## Watch out

- The window binds no shortcut itself. `pico/keys-ui` turns keys into commands, so with it off Command+W closes nothing: [Keys and the menu](docs/keys-and-menu.md).
- The window runs the page that pico built at its start, and opens another when pico has one. A host's page knows of no other host.
- Changed window code restarts the app once: [details](docs/page-and-main-process.md).
- A theme plugin restyles the window through tokens: [The look](docs/look.md). What a page may ask of the main process: [The page and the main process](docs/page-and-main-process.md).
