# @usepico/keys-ui

Runs the window's keyboard shortcuts: it binds keys to the commands that UI plugins offer, shows a keyboard button at the end of the desktop window's top bar, and lists the shortcuts.

Owns: the hook `pico/keys-ui/bindings`, which holds which key runs which command and, for a key that belongs to one sidebar, which sidebar; the key notation it takes, such as `Mod+N`, `Ctrl+Shift+Tab`, `F11` or, per system, `{ mac, windows, linux }`; the Features `pico/keys-ui/bar`, `pico/keys-ui/hint` with props `{ command }`, which draws the key that runs the command now and nothing when it has none, and `pico/keys-ui/notice` with props `{ text }`, which draws the line that says why a command did not act as a failed shortcut's does, and nothing for null, so the plugin that draws it ends it after three seconds; the command `pico/keys-ui/show` that opens the list; and the bindings of `Mod+W`, `Mod+Shift+W`, `Mod+T`, `Mod+1` to `Mod+9` and `Mod+Shift+T` to the window's commands that close a tab, close the window, open a tab's menu, show a tab and reopen a closed one, of `Mod+B` to `pico/ui/toggle-sidebar`, of `Mod+/` to `pico/keys-ui/show` and of `Ctrl+Tab` and `Ctrl+Shift+Tab` to the window's commands that switch between recently used tabs.

Rules for other plugins:

- A plugin gets a shortcut by offering a command with `commands` of `UiPlugin.define` and adding a binding to the hook. It listens to no key of the document for a shortcut.
- A binding with a sidebar holds while the current Space's sidebar is set to that Feature, also while it is hidden. One without holds in every Space.
- A button that stands for a command names it in `data-command`. This plugin titles it with the command's label and its present key, such as `Open a tab (⌘T)`, when the pointer enters it or the focus arrives, so a shell never writes a key, and a button of a command with no key has no title.
- A binding on a digit also matches the physical digit key, with Shift not held, when no binding is on the character the press typed.
- A dialog that names a command in `data-command` still takes that command's key while it is open, so the key closes it; every other key waits until it has closed.
- `Ctrl` is the Control key on every system and `Mod` is Command on a Mac and Control elsewhere, so `Mod+Tab` and `Ctrl+Tab` are one key on Windows and Linux. A key that clashes on any of the three systems is refused, whichever one runs.
- A key the focus is in a text field for is taken only when it has Mod or Ctrl, or is a function key. Enter, arrows and Escape in fields and menus are never commands, and a key an element has already taken is left to it.
- The list shows a command by its label and each key in the platform's notation, such as `⌃⇥` on a Mac and `Ctrl+Tab` elsewhere, grouped by sidebar. A command with a binding that no plugin offers, such as one of a plugin that is off, is neither run nor listed.
- With pico/keys-ui off, the window has no shortcut and no keyboard button. The phone app shows no top bar, so it has none either.
