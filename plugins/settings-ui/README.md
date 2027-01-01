# @usepico/settings-ui

Shows every plugin's settings, and the plugins themselves, each in a tab of its own in the desktop window and on the phone. You change several at once and save them together.

![The Settings tab after searching for "days to keep": one changed value and the bar with Review, Discard and Save](docs/settings.png)

## How it behaves

- The Settings tab lists every setting pico has, grouped by plugin, and knows none by name. The search box filters them.
- A setting's type picks its control: a switch, a select, a number or text field, or a list or dict of these. Any other type gets a field that takes JSON.
- Nothing is sent before Save. The tab gets a mark while it holds unsaved changes.
- Unsaved changes survive a reload and a closed and reopened tab, and go when the window closes.
- The Plugins tab lists every plugin with a switch. This plugin, the plugins it requires and `pico/server` have none, and their rows say that `pico.toml` can turn them off.
- A plugin row says why its UI did not load in this window. Its switch stays on, since its daemon half still runs.
- Both tabs offer Restart pico while a saved change of either waits for one. One restart applies both.
- A secret has its own row with Set, Replace, Remove and Save. It applies at once, is not a draft, and is not an unsaved change. The typed text stays in the page's memory only.

## Watch out

- A named type that no plugin draws, such as `acme/notes/Color`, shows the JSON field. To draw it, read [Draw a setting's control](docs/draw-a-control.md).
- Mod+, opens the Settings tab, the open one in any Space when there is one.
