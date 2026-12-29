# @usepico/keys-ui

Runs the window's keyboard shortcuts: it binds keys to the commands that UI plugins offer, shows a keyboard button at the end of the desktop window's top bar, and lists the shortcuts.

Owns: the hook `pico/keys-ui/bindings`, which holds which key runs which command and, for a key that belongs to one sidebar, which sidebar; the key notation it takes, such as `Mod+N`; the Feature `pico/keys-ui/bar`; the command `pico/keys-ui/show` that opens the list; and the bindings of `Mod+B` to `pico/ui/toggle-sidebar` and of `Mod+/` to `pico/keys-ui/show`.

Rules for other plugins:

- A plugin gets a shortcut by offering a command with `commands` of `UiPlugin.define` and adding a binding to the hook. It listens to no key of the document for a shortcut.
- A binding with a sidebar holds while the current Space's sidebar is set to that Feature, also while it is hidden. One without holds in every Space.
- A key the focus is in a text field for is taken only when it has Mod. Enter, arrows and Escape in fields and menus are never commands, and a key an element has already taken is left to it.
- The list shows a command by its label and each key in the platform's notation, grouped by sidebar. A command with a binding that no plugin offers, such as one of a plugin that is off, is neither run nor listed.
- With pico/keys-ui off, the window has no shortcut and no keyboard button. The phone app shows no top bar, so it has none either.
