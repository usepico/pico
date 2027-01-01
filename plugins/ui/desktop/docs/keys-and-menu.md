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

## The switcher

The window reads only which modifiers are held, for the switcher of recent tabs. The open list also takes Escape.

- It lists every tab of every Space, with its Space name, and opens only when there is another tab to go to.
- Its list shows 120 ms after a recent-tab command while Control, Alt or Command is still held, never takes the focus, and ends without a switch when the window loses focus.
- The order of recently used tabs lives in memory. A restart seeds it from the layout: the shown tab of each Panel, those of the current Space first, then the other tabs in Panel order.
