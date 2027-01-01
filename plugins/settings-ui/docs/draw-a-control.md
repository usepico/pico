# Draw a setting's control

A setting whose type is named like an action, `scope/plugin/Name` such as `pico/models/ModelRef`, gets the JSON field unless a UI plugin draws it. A type with any other name gets the control of its shape, unless a UI plugin draws it too. The owner's daemon plugin does not require `pico/settings-ui`, so turning that off never takes the owner's own UI with it.

## Steps

1. Make the Feature with `Control("<your plugin>/<control>")` from `@usepico/settings-ui/api`, such as `Control("acme/color-ui/color")`.
2. Draw it with `toLayer` in the `features` of your UI plugin.
3. Add a handler to the hook `pico/settings-ui/controls` that maps the type's name to the Feature: `"acme/notes/Color": "acme/color-ui/color"`.

The Feature gets the value, `null` while the field is empty, and reports each edit as `Changed` with the new value, `null` when the person emptied it. A missing Feature, or one that throws, leaves the JSON field. The rules for the hook are in its description in [src/api.ts](../src/api.ts).

## Example

[color-ui](../../ui/test/fixtures/color-ui/src/ui.ts) draws `acme/notes/Color` as three swatches. The window tests load it as a user plugin.
