import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";

class Notes extends Feature.Service<Notes>()("acme/side-preset-ui/notes", {
  props: Schema.Struct({}),
}) {}

const NotesView = Html.component({
  name: "SideNotes",
  props: Notes.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p("Notes beside the work"),
});

const notes = { feature: "acme/side-preset-ui/notes", props: {} };

export default UiPlugin.define(UiPlugin.api("acme/side-preset-ui", { features: [Notes] }), {
  features: Notes.toLayer(NotesView),
  titles: [UiPlugin.title(Notes, "Notes")],
  presets: [
    UiPlugin.preset({
      id: "acme/side-preset-ui/with-notes",
      label: "Notes beside",
      note: "A column of notes on the right",
      panels: {
        row: [{ panel: "main" }, { panel: "side", share: 0.3, min: 320, max: 480 }],
      },
      tabs: Effect.succeed({ side: [notes] }),
    }),
    UiPlugin.preset({
      id: "acme/side-preset-ui/stacked",
      label: "Stacked",
      panels: {
        column: [
          { panel: "top", share: 0.3, max: 240 },
          { row: [{ panel: "left" }, { panel: "right", share: 0.4 }] },
        ],
      },
      tabs: Effect.succeed({ top: [notes] }),
    }),
    UiPlugin.preset({
      id: "acme/side-preset-ui/empty-beside",
      label: "Beside, empty",
      panels: {
        row: [{ panel: "main" }, { panel: "side", share: 0.3, min: 320, max: 480 }],
      },
      tabs: Effect.succeed({}),
    }),
    UiPlugin.preset({
      id: "acme/side-preset-ui/empty-stacked",
      label: "Stacked, empty",
      panels: {
        column: [
          { panel: "top", share: 0.3, max: 240 },
          { row: [{ panel: "left" }, { panel: "right", share: 0.4 }] },
        ],
      },
      tabs: Effect.succeed({}),
    }),
    UiPlugin.preset({
      id: "acme/side-preset-ui/broken",
      label: "Broken",
      panels: { panel: "main" },
      tabs: Effect.die("no tabs today"),
    }),
    UiPlugin.preset({
      id: "acme/side-preset-ui/missing-tab",
      label: "Missing tab",
      panels: { panel: "main" },
      tabs: Effect.succeed({
        main: [{ feature: "acme/gone-ui/page", props: {} }],
      }),
    }),
  ],
});
