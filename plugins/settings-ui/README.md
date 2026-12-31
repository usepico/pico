# @usepico/settings-ui

Shows in the desktop window and on the phone the settings of every plugin and the plugins themselves, each in a tab of its own, to change several of either at once and save them together.

Owns: the Features `pico/settings-ui/settings` and `pico/settings-ui/plugins`, the tabs Settings and Plugins, which it marks while they have unsaved changes; the UI hook `pico/settings-ui/controls`, which maps the name of a type to the Feature that draws its control; and `Control(name)` in `@usepico/settings-ui/api`, which makes that Feature; and the command `pico/settings-ui/open`, which `pico/keys-ui` binds to `Mod+,` in every sidebar. It shows the Settings tab, the one that is open in any Space when there is one, and leaves it in front when it already is.

Rules for other plugins:

- The Settings tab draws every row `pico/settings/list` gives and knows no setting by name. A control comes from the setting's JSON Schema: a switch, a select, a number or text field, a list or a dict of these, and else a field that takes JSON, which is also the control of a type named like an action, such as `acme/notes/Color`, that no plugin draws.
- To draw a named type, such as `pico/models/ModelRef`, in its own way, a UI plugin provides `Control("<its name>/<control>")` and adds a `controls` handler that maps the type's name to it. The control gets the value, null while empty, and reports `Changed`. A missing Feature or one that throws leaves the JSON field. The owner's daemon plugin does not require `pico/settings-ui`, or turning this plugin off would take the owner's own UI with it.
- The Plugins tab lists every plugin of `pico/daemon/switches`. It locks this plugin, the plugins it requires and `pico/server`, which have no switch, and says that `pico.toml` can turn them off.
- The Plugins tab says on a plugin's row why its UI did not load in this window, from `UiPlugin.LoadFailures`, while the plugin's switch stays on, because its daemon half still runs.
- A secret has a row of its own with Set, Replace, Remove and Save. It applies at once, is not a draft, does not count as an unsaved change, and its typed text stays in the page's memory only.
- Nothing else is sent before Save. Each tab's unsaved changes stay in the window's sessionStorage, so they survive a closed and reopened tab and a reload, and go when the window closes. Both tabs offer "Restart pico" while a saved change of either waits for a restart, and one restart applies both.
