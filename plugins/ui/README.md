# @usepico/ui

Lets a plugin put its own page in pico's window, on the desktop and on the phone. The plugin adds a `./ui` file, and the window shows the screens it offers, called Features, as tabs.

This `src/ui.ts` adds a tab named Hello:

```ts
class Hello extends Feature.Service<Hello>()("acme/hello-ui/hello", {
  props: Schema.Struct({}),
}) {}

const View = Html.component({
  name: "Hello",
  props: Hello.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p("Hello from acme/hello-ui"),
});

export default UiPlugin.define(UiPlugin.api("acme/hello-ui", { features: [Hello] }), {
  features: Hello.toLayer(View),
  tabs: [Hello],
  titles: [UiPlugin.title(Hello, "Hello")],
});
```

![The window with the Hello tab chosen from the + menu, showing "Hello from acme/hello-ui"](docs/hello.png)

[Write the page half](docs/write-a-page.md) has the other two files and the imports.

## How it behaves

- The window loads `./ui` of each plugin that is on. The daemon keeps no UI data.
- `tabs` puts a Feature in the + menu. `UiPlugin.title` names the tab.
- A plugin replaces another plugin's Feature, or changes a hook value such as the theme or the icons.
- On the phone each tab is a page pushed on a stack.

## Watch out

- Your Features carry your plugin's name. Another plugin's Feature changes only through [`replaces`](docs/replace-a-feature.md).
- Open tabs with [`Layout.open`](docs/open-tabs.md), and read pico through [`Daemon` and `Entries`](docs/read-sessions.md). A page never opens a connection.
- [Drafts](docs/drafts.md), [commands and openers](docs/commands-and-openers.md), [links](docs/links.md), [colors, icons and CSS](docs/colors-icons-css.md), [tabs, titles and layouts](docs/tabs-and-layouts.md), [hooks that change while the window runs](docs/live-hooks.md), [what the window gives a page](docs/window-services.md) and [frames](docs/frames.md) each have a page.
