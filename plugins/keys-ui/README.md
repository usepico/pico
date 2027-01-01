# @usepico/keys-ui

Runs the desktop window's keyboard shortcuts, and lists them from a keyboard button at the end of the top bar.

![The list of shortcuts, each command with its key, grouped by sidebar](docs/list.png)

The picture is from Linux. A Mac writes `Ctrl+W` as `⌘W` and `Ctrl+Tab` as `⌃⇥`.

## How it behaves

- `Mod+/` or the keyboard button opens the list: each command by its label and its key.
- `Mod` is Command on a Mac and Control elsewhere. `Ctrl` is Control everywhere. Enter, the arrow keys and Escape cannot be bound.
- A key can mean different things in different sidebars: `Mod+N` is New session in the Sessions sidebar and Start automation in the Automations sidebar.
- In a text field a key counts only with `Mod` or `Ctrl`, or as a function key.
- While a dialog is open, shortcuts wait, except the key of the command that opened it. That key runs the command again, and the command closes the dialog.
- A command that no plugin offers is neither run nor listed.

## Watch out

- A key that two bindings share on any system, in one sidebar or in every sidebar, is refused: the changes of the plugin that adds the second one are skipped with a warning, and the rest of it works.
- With `keys-ui` off the window has no shortcuts and no keyboard button. The phone app has no top bar, so it has none either.
- To add a shortcut, or to show a command's key in your own UI, read [Shortcuts in your plugin](docs/shortcuts-in-your-plugin.md).
