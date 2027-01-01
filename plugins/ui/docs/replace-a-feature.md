# Replace a Feature

Use this to change how another plugin's screen looks or works, for example the row of the session list.

## Name the Feature in `replaces`

A plugin's `features` provides only Features named under its own plugin name. To change another plugin's Feature, name it in `replaces`:

```ts
UiPlugin.define(api, {
  replaces: SessionRow.toLayer(MyRow),
});
```

`replaces` is a `Layer` like `features`, and the window gives the Feature your implementation.

## Which implementation the window uses

| Loaded plugins that replace the Feature | The window shows                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| exactly one                             | that plugin's implementation, also when the owner is not loaded                                                                         |
| none                                    | the owner's, or the `fallback` of `Feature.render` when the owner is not loaded                                                         |
| several                                 | the owner's, and the + menu names the plugins to turn off in `pico.toml`. When the owner is not loaded, no plugin provides the Feature. |

The + menu also says which replacement it uses, and why it left one out. A plugin that puts its own Feature in `replaces`, or a name outside its own in `features`, has that entry left out, with a note in the menu. The rest of the plugin stays.

## Show the owner's Feature inside yours

`UiPlugin.original(Feature)` gives a Feature under which the window provides the owner's implementation. Render it from your component to wrap the original.

- A replacer that uses `UiPlugin.original` requires the owner on the daemon side, so the owner is on whenever the replacer is.
- Never name a Feature `<name>/original`. The window keeps that name for the owner's implementation of `<name>`, and leaves out a plugin's own Feature of that name.

## Change the smallest thing

Prefer a hook handler, or the replacement of a small Feature the owner offers, to the replacement of a whole view. Then the owner's later changes to the rest keep working.
