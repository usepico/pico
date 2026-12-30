import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Html from "effect/ui/html/Html";
import { ToolContent, ToolView } from "@usepico/conversation-ui/api";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { editViewType } from "../api.ts";
import { type DiffRow, parseDiff } from "../diff.ts";
import styles from "./edit.module.css";

// What pico/tools stores of the output: the action's output less the field the model reads as text.
const Output = Schema.Struct(Struct.omit(FilesToolsApi.actions.edit.output.fields, ["text"]));
const decodeOutput = Schema.decodeUnknownOption(Output);

const rowOf = (h: Html.H<never>, { sign, line, text }: DiffRow, key: string) => {
  const element = sign === "+" ? h.ins : sign === "-" ? h.del : h.div;
  return element
    .key(key)
    .class(styles.row)
    .attr("data-sign", sign)
    .children(
      h.span.class(styles.number).children(String(line)),
      h.span.class(styles.sign).children(sign),
      h.span.class(styles.text).children(text),
    );
};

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
    const digits = Math.max(1, ...diff.rows.map(({ line }) => String(line).length));
    return h.div.class(styles.edit).children(
      h.p
        .class(styles.header)
        .children(
          output.tag === undefined && h.b.class(styles.deleted).children("Deleted"),
          h.span.children(output.path),
        ),
      diff.rows.length > 0 &&
        h.div
          .class(styles.diff)
          .attrs({ role: "region", "aria-label": "Diff", tabindex: "0" })
          .style({ "--digits": String(digits) })
          .children(
            ...diff.rows.flatMap((each, index) => [
              each.jump && h.div.key(`gap ${index}`).class(styles.gap).attr("role", "separator"),
              rowOf(h, each, `row ${index}`),
            ]),
          ),
      diff.rows.length === 0 && h.p.class(styles.note).children(result.text),
      diff.cut !== undefined &&
        h.p
          .class(styles.note)
          .children(`Diff cut: ${diff.cut.kept} of ${diff.cut.total} characters shown`),
    );
  },
});
