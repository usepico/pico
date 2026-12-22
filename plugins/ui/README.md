# @usepico/ui

Tells a front-end which plugins have front-end code and serves that code by its sha256, and gives that code the SDK it is written with.

Owns: the term bundle, a plugin's front-end code file, which a front-end fetches by its sha256; the term UI plugin, what a bundle's default export defines with `UiPlugin.define`; `UiHook`, a value a UI plugin passes through the pure handlers other UI plugins add; `Daemon`, the service through which front-end code calls pico/server; and `Layout`, the Command through which it opens tabs.

Rules for other plugins:

- The daemon holds only where each bundle is; titles, layout and other UI data live in the bundles and on the device that runs them.
- A plugin's `./ui` export default-exports `UiPlugin.define` of the `UiPlugin.api` named for that plugin. It imports `@usepico/ui/client` and `/api` entries, and reaches pico/server only through `Daemon`.
- A daemon plugin that offers a bundle requires `UiApi`, so turning pico/ui off turns it off.
- The window gives every Feature the Features of every loaded UI plugin; where two provide one, the first by plugin name wins, except inside a plugin whose layer gives its own components that Feature.
