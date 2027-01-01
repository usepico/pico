# @usepico/ui

Lets a plugin add screens to pico's window, on the desktop and on the phone. The plugin brings a `./ui` file, and the window shows each screen in it as a tab.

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

![The window with one tab, Hello, that shows "Hello from acme/hello-ui"](docs/hello.png)

[Write the page half](docs/write-a-page.md) has the other two files, the imports and an example with a button.

## How it behaves

- The `./ui` file is the plugin's page half, the code that runs in the window. The daemon half runs in pico's background process and keeps no UI data.
- A Feature is one screen or a part of one. `tabs` puts it in the + menu, and `UiPlugin.title` names its tab.
- A plugin can replace another plugin's Feature. It can also change values that the window hands to every plugin, called hooks, such as the theme's colors or the icons.
- On the phone each tab is a page pushed on a stack.

Topics: [write a page](docs/write-a-page.md), [open tabs](docs/open-tabs.md), [read sessions](docs/read-sessions.md), [replace a Feature](docs/replace-a-feature.md), [drafts](docs/drafts.md), [commands and openers](docs/commands-and-openers.md), [links](docs/links.md), [colors, icons and CSS](docs/colors-icons-css.md), [tabs and layouts](docs/tabs-and-layouts.md), [live hooks](docs/live-hooks.md), [window services](docs/window-services.md), [frames](docs/frames.md).

## Watch out

- Your Features carry your plugin's name. Another plugin's Feature changes only through `replaces`.
- Open tabs with `Layout.open`, and read pico through `Daemon` and `Entries`. A page never opens a connection.
