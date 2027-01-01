# Shortcuts in your plugin

## Add a shortcut

1. Offer a command in the `commands` of `UiPlugin.define`.
2. Add a binding with the hook `pico/keys-ui/bindings`: `{ key: "Mod+N", command: "acme/notes/new" }`. Add `sidebar` to hold the key only while that sidebar Feature is chosen.

Listen to no key of the document yourself. The key notation and the clash rule are in the description of the hook in [src/api.ts](../src/api.ts).

## Show the key on a button

Name the command in `data-command` on the button. When the pointer enters it or it gets the focus, this plugin sets its title to the command's label and present key, such as `Open a tab (⌘T)`. A command with no key gets no title. The shell never writes a key.

## Show the key as text

Draw the Feature `pico/keys-ui/hint` with props `{ command }`. It draws the key that runs the command now, and nothing when there is none.

## Say why a command did nothing

Draw the Feature `pico/keys-ui/notice` with props `{ text }`, the way a failed shortcut does. It draws the line, and nothing for `null`. The plugin that draws it sets `text` back to `null` after three seconds.

## Let a dialog's key close it

An open dialog blocks every shortcut. Put `data-command="<command>"` on a dialog that a command opens, and that command's key still works while it is open. The key runs the command again, so the command must close the dialog. With several dialogs open, every one must carry `data-command` of that same command, or the key is blocked.
