# Keys and the menu

The window binds no key itself. It offers commands, and `pico/keys-ui` binds keys to them ([its README](../../../keys-ui/README.md)).

| Command                                                  | What it does                                                                                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pico/ui/toggle-sidebar`                                 | Shows or hides the sidebar.                                                                                                                                                   |
| `pico/ui/close-tab`, `pico/ui/close-window`              | Close the tab, or the window. `close-tab` on a Panel with no tab closes the Panel, then the Space when that was its only Panel, then the window when that was the only Space. |
| `pico/ui/open-tab`                                       | Asks for a new tab, as the + of a Panel does.                                                                                                                                 |
| `pico/ui/go-to-tab-1` to `pico/ui/go-to-tab-9`           | Go to the nth tab of the Panel in use, and `go-to-tab-9` to its last tab.                                                                                                     |
| `pico/ui/reopen-closed`                                  | Reopens the last closed tab or Space.                                                                                                                                         |
| `pico/ui/next-recent-tab`, `pico/ui/previous-recent-tab` | Walk the tabs in the order of use.                                                                                                                                            |

## The application menu

The menu is Electron's default, with the close item on `CmdOrCtrl+Shift+W` and nothing on `CmdOrCtrl+W`. So past a dialog, or with `pico/keys-ui` off, Command+W closes nothing, and Shift+Command+W still closes the window.

## Switching hosts

The app, not `pico/keys-ui`, reads these keys, from any host's page and from the app's own page, so that they work when a host has no keys-ui.

| Key on a Mac   | Key on Windows and Linux | What it does                           |
| -------------- | ------------------------ | -------------------------------------- |
| Control+1 to 9 | Alt+1 to 9               | Shows the nth host of the list.        |
| Control+0      | Alt+0                    | Opens the menu of hosts, or closes it. |

The physical digit key counts, with exactly that one modifier, so a layout that needs Shift for a digit works and AltGr (Control and Alt together) is left alone. The app takes Control+1 to 9 on a Mac from the page also when no such host exists, so that a page cannot count the hosts. On Windows and Linux Control+1 to 9 stays the tab keys of `pico/keys-ui`. The menu's zoom, reload and developer tools items act on the page on screen, also while the menu of hosts holds the focus.

## The switcher

The window reads only which modifiers are held, for the switcher of recent tabs. The open list also takes Escape.

- It lists every tab of every Space, with its Space name, and opens only when there is another tab to go to.
- Its list shows 120 ms after a recent-tab command while Control, Alt or Command is still held, never takes the focus, and ends without a switch when the window loses focus.
- The order of recently used tabs lives in memory. A restart seeds it from the layout: the shown tab of each Panel, those of the current Space first, then the other tabs in Panel order.
