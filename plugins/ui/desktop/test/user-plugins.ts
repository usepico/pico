// Plugins as a user writes them, for a home's user/plugins/, whose page halves show a tab with a button.
import * as Effect from "effect/Effect";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";

export type Files = Readonly<Record<string, string>>;

export const written = (home: string, folder: string, files: Files) =>
  Effect.forEach(
    Object.entries(files),
    ([path, text]) => {
      const file = `${home}/user/plugins/${folder}/${path}`;
      return Effect.andThen(
        makeDirectory(file.slice(0, file.lastIndexOf("/"))),
        writeFile(file, text),
      );
    },
    { discard: true },
  );

// The plugin @me/<name>, whose tab me/<name>/panel shows text, and beside its button how often the daemon half
// was asked. imports goes at the top of its ui.ts, draws runs at each drawing of the tab, and clicked at each
// press of the button.
export const panel = (
  name: string,
  {
    text = `${name} works`,
    imports = "",
    draws = "",
    clicked = "",
    contributes = "",
  }: {
    readonly text?: string;
    readonly imports?: string;
    readonly draws?: string;
    readonly clicked?: string;
    readonly contributes?: string;
  } = {},
): Files => ({
  "package.json": JSON.stringify({
    name: `@me/${name}`,
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/api.ts": `import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
export const Api = Plugin.api("me/${name}", {
  actions: { ask: Action.command({ description: "Counts how often it was asked.", output: Schema.Int }) },
});
`,
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { Api } from "./api.ts";
let asked = 0;
export default Plugin.define(Api, {
  setup: () => Effect.succeed({ ask: { run: () => Effect.sync(() => (asked += 1)) } }),
});
`,
  "src/ui.ts": `${imports}
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Daemon, Theme, UiPlugin } from "@usepico/ui/client";
import { Api } from "./api.ts";

class Panel extends Feature.Service<Panel>()("me/${name}/panel", { props: Schema.Struct({}) }) {}
class Ask extends Command.Service<Ask>()("me/${name}/Ask", {
  success: Schema.Int,
  error: Schema.String,
}) {}
const ask = Ask.toLayer(
  Daemon.useSync((daemon) => () => Effect.mapError(daemon.call(Api.actions.ask, {}), String)),
);

Reflect.set(globalThis, "got", {
  ...Reflect.get(globalThis, "got"),
  "me/${name}": { succeed: Effect.succeed },
});

const Message = UiSchema.TaggedEnum({ Clicked: {}, Told: { text: Schema.String } });
const View = Html.component({
  name: "Panel",
  props: Panel.props,
  model: Schema.Struct({ told: Schema.String }),
  message: Message,
}).make({
  init: () => ({ told: "" }),
  update: {
    Clicked: ($) => {
      ${clicked}
      return $.run(
        Ask.make().pipe(
          Command.match({
            onSuccess: (count) => Message.Told({ text: \`asked \${count}\` }),
            onFailure: (text) => Message.Told({ text }),
          }),
        ),
      );
    },
    Told: ($, { text }) => $.set({ told: text }),
  },
  view: (h, { told }) => {
    ${draws}
    return h.section
      .attr("aria-label", "${name}")
      .children(
        h.p(${JSON.stringify(text)}),
        h.button.on("click", Message.Clicked()).children("Ask"),
        h.p(told),
      );
  },
});

export default UiPlugin.define(UiPlugin.api("me/${name}", { features: [Panel] }), {
  features: Panel.toLayer(View).pipe(Layer.provideMerge(ask)),
  tabs: [Panel],
  ${contributes}
});
`,
});

// An effect of the plugin's own, which throws when a page or a daemon runs it.
export const ownEffect: Files = {
  "node_modules/effect/package.json":
    '{ "name": "effect", "version": "4.2.2", "type": "module", "exports": { ".": "./dist/index.js", "./*": "./dist/*.js" } }',
  "node_modules/effect/dist/Effect.js": 'throw new Error("the plugin\'s own effect");\n',
};
