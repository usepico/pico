import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import { ModelRef } from "@usepico/models/api";
import { Setting, SettingsApi } from "@usepico/settings/api";

const Color = Schema.String.annotate({ identifier: "acme/notes/Color" });

const declared = [
  Setting.define({
    key: "acme/settings-notes/sort",
    title: "Sort order",
    description: "How notes are ordered in the list.",
    schema: Schema.Literals(["newest", "oldest", "title"]),
    default: "newest",
  }),
  Setting.define({
    key: "acme/settings-notes/tags",
    title: "Tags",
    description: "The tags a new note may carry.",
    schema: Schema.Array(Schema.String),
    default: ["todo"],
  }),
  Setting.define({
    key: "acme/settings-notes/frame",
    title: "Frame",
    description: "The size of a note's frame.",
    schema: Schema.Struct({ width: Schema.Int, label: Schema.String }),
    default: { width: 320, label: "note" },
  }),
  Setting.define({
    key: "acme/settings-notes/color",
    title: "Color",
    description: "The color of a note.",
    schema: Color,
    default: "#ffd166",
  }),
  Setting.define({
    key: "acme/settings-notes/reviewer",
    title: "Reviewer model",
    description: "The model that reviews a note.",
    schema: Schema.NullOr(ModelRef),
    default: null,
  }),
  Setting.define({
    key: "acme/settings-notes/panel",
    title: "Panel models",
    description: "The models that vote on a note.",
    schema: Schema.Array(ModelRef),
    default: [],
  }),
];

export default Plugin.define(Plugin.api("acme/settings-notes", {}), {
  requires: [SettingsApi],
  setup: () => Effect.all(declared, { discard: true }),
});
