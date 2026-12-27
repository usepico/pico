# @usepico/settings-ui

Shows in the desktop window and on the phone the settings of every plugin and the plugins themselves, to change several of either at once and save them together.

Owns: the Feature `pico/settings-ui/settings`, a tab with two pages, Settings and Plugins; the UI hook `pico/settings-ui/controls`, which maps the name of a type to the Feature that draws its control; and `Control(name)` in `@usepico/settings-ui/api`, which makes that Feature.

Rules for other plugins:

- The Settings page draws every row `pico/settings/list` gives and knows no setting by name. A control comes from the setting's JSON Schema: a switch, a select, a number or text field, a list or a dict of these, and else a field that takes JSON, which is also the control of a type named like an action, such as `acme/notes/Color`, that no plugin draws.
- To draw a named type, such as `pico/models/ModelRef`, in its own way, a UI plugin provides `Control("<its name>/<control>")` and adds a `controls` handler that maps the type's name to it. The control gets the value, null while empty, and reports `Changed`. A missing Feature or one that throws leaves the JSON field. The owner's daemon plugin does not require `pico/settings-ui`, or turning this plugin off would take the owner's own UI with it.
- The Plugins page lists every plugin of `pico/daemon/switches`. It locks this plugin, the plugins it requires and `pico/server`, which have no switch, and says that `pico.toml` can turn them off.
- Nothing is sent before Save. Each page's unsaved changes stay in the window's sessionStorage, so they survive a page switch, a closed and reopened tab and a reload, and go when the window closes.
