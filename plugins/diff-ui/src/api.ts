import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { FileView } from "@usepico/files-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const DiffUiApi = Plugin.api("pico/diff-ui", {});

export const patchViewType = "pico/diff-ui/patch";

export const DiffRow = Schema.Struct({
  sign: Schema.Literals([" ", "+", "-"]),
  line: Schema.Int,
  text: Schema.String,
});
export type DiffRow = typeof DiffRow.Type;

export class DiffView extends Feature.Service<DiffView>()("pico/diff-ui/diff", {
  props: Schema.Struct({
    path: Schema.String,
    from: Schema.optionalKey(Schema.String),
    change: Schema.optionalKey(
      Schema.Literals(["modified", "added", "deleted", "renamed", "copied"]),
    ),
    hunks: Schema.Array(Schema.Array(DiffRow)),
    notes: Schema.Array(Schema.String),
    height: Schema.Literals(["capped", "content"]),
  }),
}) {}

export const DiffUi = UiPlugin.api("pico/diff-ui", {
  features: [DiffView, FileView(patchViewType)],
});
