// A plugin whose row hook comes from a Stream over a setting, so that the composer's row changes as soon as the
// setting is saved: "added" appends a chip, "moved" puts Send on the left, "dropped" removes Attach. As a user's
// plugin it is written into a home's user/plugins/.
import type { Files } from "./user-plugins.ts";

export const rowSide = "me/row-live/side";

export const meRowLive: Files = {
  "package.json": JSON.stringify({
    name: "@me/row-live",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import { Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import * as Schema from "effect/Schema";

export default Plugin.define(Plugin.api("me/row-live", {}), {
  requires: [SettingsApi],
  setup: () =>
    Setting.define({
      key: "${rowSide}",
      title: "Row",
      description: "How the composer's row is arranged.",
      schema: Schema.Literals(["normal", "added", "moved", "dropped"]),
      default: "normal",
    }),
});
`,
  "src/ui.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ComposerUi, ItemView, itemTypes } from "@usepico/composer-ui/api";
import { SettingsApi } from "@usepico/settings/api";
import { Daemon, UiPlugin } from "@usepico/ui/client";

const Extra = ItemView("me/row-live/extra");
const ExtraChip = Html.component({
  name: "ExtraChip",
  props: Extra.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.span.attr("data-live-extra", "").children("extra"),
});

export default UiPlugin.define(UiPlugin.api("me/row-live", { features: [Extra] }), {
  features: Extra.toLayer(ExtraChip),
  hooks: Stream.unwrap(
    Effect.map(Daemon, (daemon) =>
      daemon.subscribe(SettingsApi.actions.watch, { keys: ["${rowSide}"] }).pipe(
        Stream.map((values) => {
          const side = values["${rowSide}"];
          return side === "normal"
            ? []
            : [
                ComposerUi.hooks.row.on("filter", (items) =>
                  side === "dropped"
                    ? items.filter(({ type }) => type !== itemTypes.attach)
                    : side === "added"
                      ? [...items, { type: ActionName.make("me/row-live/extra"), side: "left" }]
                      : items.map((item) =>
                          item.type === itemTypes.send ? { ...item, side: "left" } : item,
                        ),
                ),
              ];
        }),
        Stream.orDie,
      ),
    ),
  ),
});
`,
};
