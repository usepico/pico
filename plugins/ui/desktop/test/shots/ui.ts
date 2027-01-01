import * as Effect from "effect/Effect";
import { openTab } from "./open.ts";
import type { PluginShots } from "./define.ts";

const helloUi = {
  "package.json": JSON.stringify(
    {
      name: "@acme/hello-ui",
      type: "module",
      exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
    },
    null,
    2,
  ),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("acme/hello-ui", {}), {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});
`,
  "src/ui.ts": `import * as Schema from "effect/Schema";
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
`,
};

export const ui: PluginShots = {
  plugin: "ui",
  home: "own",
  size: { width: 560, height: 200 },
  toml: '[plugins."@acme/hello-ui"]\nenabled = true\n',
  plugins: { "hello-ui": helloUi },
  prepare: () => Effect.void,
  shots: [
    {
      name: "hello",
      act: (page) => openTab(page, "Hello"),
      wait: 'text="Hello from acme/hello-ui"',
      shoot: ["body"],
      margin: 0,
    },
  ],
};
