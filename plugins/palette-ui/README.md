# @usepico/palette-ui

Opens one search box over the desktop window at Mod+K, with a group of rows for each source: the window's commands, its pages, and whatever other plugins add.

Owns: the term source, a group of the box that a plugin provides with `PaletteSource(type).toLayer({ search })`, the hook `pico/palette-ui/sources`, which lists the groups in the order they show, `matchItems`, which sources use to match and mark a query, the command `pico/palette-ui/open`, which its `Mod+K` binding runs and which closes the box while it is open, and the Feature `pico/palette-ui/box`, which has no button, no icon and no width.

Rules for other plugins:

- A plugin adds a group by adding `{ type, title }` to the hook, with a type under its own plugin name, and providing the source of that type in the `features` of its UI plugin. A listed type nobody provides shows no group and is warned about once.
- `search(query)` answers a Stream of whole lists of items, each replacing its group's rows. The first may take any time, the next letter interrupts it, and "" asks for the rows to show before the user has typed. An item is `{ id, label, detail?, marks?, run }`: `marks` are `[start, end)` ranges of the label to draw bold, and `run` is like a command's, which answers the tab to open, null, or `CommandFailed` with one line for the person. Both may use what the layer was built with.
- A source that throws, fails, sends a malformed item or never answers has a line in its group and leaves the others alone, and one that fails with `CommandFailed` is asked again every second, its line staying until it answers; an id sent twice shows once, and a source with no answer after ten seconds is warned about once. A group with no rows shows nothing, and "No matching results." shows only when every group answered with rows and none has one. After a letter a group keeps drawing its last rows, which cannot be chosen, until it answers or 200 ms pass, and then says it is loading.
- `run` starts after the box has closed and the focus is back. A tab to open should use `where: "reveal"` to show a tab that is open already.
- The box draws the key of each command with `pico/keys-ui/hint` and a failed command's line with `pico/keys-ui/notice`, and takes the second press of its own key because its dialog names the command in `data-command`.
