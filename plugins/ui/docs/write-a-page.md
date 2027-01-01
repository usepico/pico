# Write the page half of a plugin

A plugin shows something in pico's window with a second entry point, `./ui`, next to its daemon entry. The daemon is pico's background process, and this second half, which runs in the window, is the page half. pico bundles `./ui` into the page when it starts, so an edit shows after pico restarts; the daemon keeps no UI data. Titles, layout and the like live in the front-end code and on the device that runs it.

## The three files

`package.json` adds the `./ui` export. That export alone puts the plugin in the desktop window, whose page each start of pico builds. The phone app shows the same page, which it fetches from pico.

```json
{
  "name": "@acme/hello-ui",
  "type": "module",
  "exports": { ".": "./src/index.ts", "./ui": "./src/ui.ts" }
}
```

`src/index.ts` is the daemon half. It requires `UiApi`, so the page half loads with it and turns off with `pico/ui`.

```ts
import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("acme/hello-ui", {}), {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});
```

`src/ui.ts` is the page half. It adds a tab named Hello, and [the README](../README.md) shows what it draws.

```ts
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";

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

Put the three files in `<home>/user/plugins/hello-ui/`, then run the check and restart from [the write-plugin skill](../../guide/skills/write-plugin/SKILL.md).

## A tab with state

A Feature keeps what changes in a model. A message says what happened, `update` answers each message with the next model, and `view` draws the model. This Feature counts clicks:

```ts
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { UiPlugin } from "@usepico/ui/client";

class Counter extends Feature.Service<Counter>()("acme/hello-ui/counter", {
  props: Schema.Struct({}),
}) {}

const Message = UiSchema.TaggedEnum({ Clicked: {} });

const View = Html.component({
  name: "Counter",
  props: Counter.props,
  model: Schema.Struct({ count: Schema.Int }),
  message: Message,
}).make({
  init: () => ({ count: 0 }),
  update: { Clicked: ($) => $.evolve({ count: (n) => n + 1 }) },
  view: (h, model) =>
    h.button.on("click", Message.Clicked()).children(`Clicked ${model.count} times`),
});

export default UiPlugin.define(UiPlugin.api("acme/hello-ui", { features: [Counter] }), {
  features: Counter.toLayer(View),
  tabs: [Counter],
  titles: [UiPlugin.title(Counter, "Counter")],
});
```

Effect's own examples of components, state, forms and commands are in a release at `packages/kernel-api/node_modules/effect/ai-docs/src/90_ui/`. Start with `01_basics/01_component.ts`.

## Rules for `src/ui.ts`

- Default-export `UiPlugin.define` of a `UiPlugin.api` that carries your plugin's name.
- Import from `@usepico/ui/client`, and from the `/api` entries of other plugins. Reach pico/server only through `Daemon` ([Read sessions and call pico](read-sessions.md)).
- Every page half runs on the window's one copy of effect, pico's own. A plugin that uses something this copy lacks is turned off alone, or the part that uses it shows the error.
- A page half runs in a browser: no `node:` modules. [Page halves](../../../packages/page-build/docs/page-halves.md) lists what keeps a plugin out of the page, which turns the plugin off.

## Features, the screens of a plugin

A Feature is one screen or part of a screen. `features` of `UiPlugin.define` provides only Features whose names start with your plugin's name. To change another plugin's Feature, see [Replace a Feature](replace-a-feature.md).

Other code renders a Feature with `Feature.render`. It checks nothing about who provides it. The `fallback` you pass shows while no loaded plugin provides the Feature, and when its implementation fails to start or its view throws.

A component finds each Feature it renders in the window's tab context. So never provide your own Features into your own components, for example with `Layer.provideMerge`: a replacement by another plugin would not reach them.

## What to read next

| You want to                                 | Read                                                     |
| ------------------------------------------- | -------------------------------------------------------- |
| Offer a tab, a sidebar, a title or a layout | [Tabs, titles and layouts](tabs-and-layouts.md)          |
| Open a tab, or take a link                  | [Open tabs](open-tabs.md), [Links](links.md)             |
| Run code from a key or the + menu           | [Commands and openers](commands-and-openers.md)          |
| Style a page and draw icons                 | [Colors, icons and CSS](colors-icons-css.md)             |
| Show HTML you did not write                 | [Show a page you did not write](frames.md)               |
| Know what the window gives a page           | [What the window gives a page](window-services.md)       |
| Change a hook handler while the window runs | [Hooks that change while the window runs](live-hooks.md) |
