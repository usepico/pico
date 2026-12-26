# @usepico/ui

Tells a front-end which plugins have front-end code and serves that code by its sha256, and gives that code the SDK it is written with.

Owns: the term bundle, a plugin's front-end code file, which a front-end fetches by its sha256; the term UI plugin, what a bundle's default export defines with `UiPlugin.define`; the hook `pico/ui/bundles`, which collects the bundles; `UiHook`, a value a UI plugin passes through the pure handlers other UI plugins add; `Daemon`, the service through which front-end code calls pico/server; `Entries`, the one through which it reads the entries of a session as the device holds them; `Layout`, the Command through which it opens tabs; and `Theme`, the hook `pico/ui/theme` that holds the CSS tokens the window writes on its root, and their defaults.

Rules for other plugins:

- The daemon holds only where each bundle is; titles, layout and other UI data live in the bundles and on the device that runs them.
- A plugin's `./ui` export default-exports `UiPlugin.define` of the `UiPlugin.api` named for that plugin. It imports `@usepico/ui/client` and `/api` entries, and reaches pico/server only through `Daemon`.
- A UI plugin reads a session's entries through `Entries`, which also answers while pico is stopped and shares one subscription among all readers of a session. A model result and a tool result come without the content `pico/conversation-ui/outline` leaves out until something fetches it with `load`, and `latest` is null while the device holds no entry of the kind. When the session is deleted, `of` fails with `Deleted` and `latest` gives null and ends.
- A UI plugin's `features` provides only Features named under its own plugin name; it changes another plugin's Feature by naming it in `replaces`. The window uses a replacement while exactly one loaded plugin replaces that Feature, and the owner's own while none or several do.
- A component finds every Feature it renders in the window's tab context, so a plugin never provides its own Features into its own components, such as with `Layer.provideMerge`; a replacement would not reach them.
- A component renders a Feature without checking that a plugin provides it. The `fallback` it gives `Feature.render` shows while no loaded plugin does, and when the implementation fails to start or its view throws. This holds for a bundle built with this repo's patched effect; one with an unpatched effect still fails when it renders a missing Feature again after its own message, or binds one as a child.
- A Command's body normally starts inside the DOM event that issued it and runs there until it first waits, so shared state it writes at once is there for the next render. A bundle with an unpatched effect may run the body after that render, and a field whose value is that state can then lose letters.
- A replacer that shows the owner's Feature inside its own through `UiPlugin.original` requires the owner on the daemon side. No plugin names a Feature `<name>/original`; the window keeps that name for the owner's implementation of `<name>`.
- A UI plugin styles its elements with the CSS Modules its `./ui` imports, `*.module.css` files whose classes the build scopes to the plugin, and takes every color from a theme token, so a theme plugin's `Theme` handler restyles all plugins.
- A list opens what the user clicks with `where: "reuse"`, which in the desktop window takes the place of a tab that shows the same Feature, the active one first, in the most recently focused Panel that has one, and leaves every other tab. `replace` takes the place of the tab whose component asks.
- A hook handler gets its own copy of the value, so what it changes in place reaches nothing else unless it returns that value. A `UiHook.define` value therefore holds only data `structuredClone` copies: no functions or class instances.
- Change the smallest thing that does the job: a hook handler or the replacement of a small Feature the owner offers before the replacement of a whole view.
