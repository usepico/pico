import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Html from "effect/ui/html/Html";
import { ToolContent, ToolView } from "@usepico/conversation-ui/api";
import { DiffView } from "@usepico/diff-ui/api";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { editViewType } from "../api.ts";
import { parseDiff } from "../diff.ts";

// What pico/tools stores of the output: the action's output less the field the model reads as text.
const Output = Schema.Struct(Struct.omit(FilesToolsApi.actions.edit.output.fields, ["text"]));
const decodeOutput = Schema.decodeUnknownOption(Output);

export const EditView = Html.component({
  name: "EditView",
  props: ToolView(editViewType).props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { result } = h.props;
    const output =
      result === null || result.failed || result.action !== FilesToolsApi.actions.edit.name
        ? undefined
        : Option.getOrUndefined(decodeOutput(result.output));
    const diff = output === undefined ? undefined : parseDiff(output.diff);
    if (result === null || output === undefined || diff === undefined)
      return ToolContent.render(h, {
        key: "content",
        props: h.props,
        fallback: () => h.span,
      });
    const empty = diff.hunks.length === 0;
    return DiffView.render(h, {
      key: "diff",
      props: {
        path: output.path,
        ...(output.tag === undefined ? { change: "deleted" as const } : {}),
        hunks: diff.hunks,
        notes: [
          ...(empty ? [result.text] : []),
          ...(diff.cut === undefined
            ? []
            : [`Diff cut: ${diff.cut.kept} of ${diff.cut.total} characters shown`]),
        ],
        height: "capped",
      },
      fallback: () =>
        ToolContent.render(h, { key: "content", props: h.props, fallback: () => h.span }),
    });
  },
});
