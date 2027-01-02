# @usepico/settings-ui

Shows every plugin's settings, and the plugins themselves, in two tabs of the desktop window and on the phone. You change several settings and save them together.

![The Settings tab after searching for "days to keep": one changed value and the bar with Review, Discard and Save](docs/settings.png)

## How it behaves

- The Settings tab lists every setting pico has, grouped by plugin. The search box filters them.
- A setting's type picks its control: a switch, a select, a number or text field, or a list or table of these. Another type gets a JSON field.
- Each tab's Save sends all its changes together, Plugins switches included, and only secrets go sooner. A tab with unsaved changes has a mark.
- Unsaved changes survive a reload and a reopened tab, and go when the window closes.
- The Plugins tab lists every plugin with a switch. This plugin, the plugins it requires and `pico/server` have none: their rows say `pico.toml` can turn them off.
- In a restricted start the Plugins tab says why at its top, and each plugin that start turned off says so.
- A plugin row says why its UI did not load here. Its switch stays on, as the plugin runs.
- A tab offers Restart pico while a saved change waits and it has no unsaved change. One restart applies both.
- A secret has its own row. Set and Replace only open the field. Save and Remove send at once, so a secret is never an unsaved change. The typed text stays in memory.

## Watch out

- A type named like an action, `scope/plugin/Name` such as `acme/notes/Color`, shows the JSON field unless a plugin draws it. To draw it, read [Draw a setting's control](docs/draw-a-control.md).
- Mod+, (⌘, on a Mac) opens the Settings tab, or shows the one open in any Space.
