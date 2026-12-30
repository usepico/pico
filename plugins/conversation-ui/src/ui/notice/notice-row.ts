import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { RowView, rowTypes } from "../../api.ts";
import { icon } from "@usepico/ui/client";
import { textLine } from "../row-list.ts";
import shared from "../row-views.module.css";
import styles from "./notice-row.module.css";

const NoticeData = Schema.Struct({ from: Schema.String, text: Schema.String });

const decodeNotice = Schema.decodeUnknownOption(NoticeData);

const ToggleMessage = UiSchema.TaggedEnum({ Toggled: {} });

const split = (text: string) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start < 0) return { first: "Empty notice", rest: undefined };
  const rest = lines.slice(start + 1).join("\n");
  return { first: lines[start] ?? "", rest: rest.trim() === "" ? undefined : rest };
};

export const Notice = Html.component({
  name: "NoticeRow",
  props: RowView(rowTypes.notice).props,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = Option.getOrUndefined(decodeNotice(h.props.row.data));
    if (data === undefined) return textLine(h, h.props.row);
    const { first, rest } = split(data.text);
    const from = `from ${data.from}`;
    const bell = icon(h, "bell", shared.icon, styles.bell, styles.mark);
    if (rest === undefined)
      return h.p
        .class(styles.line)
        .children(bell, h.span.children(first, h.span.class(styles.from).children(` ${from}`)));
    return h.div.children(
      h.button
        .class(shared.toggle, styles.toggle)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children(
          bell,
          h.span.class(styles.first).children(first),
          icon(h, "chevron-right", shared.icon, shared.chevron, styles.mark),
        ),
      model.open &&
        h.div
          .class(shared.detail)
          .children(
            h.pre.class(shared.block, styles.body).children(rest),
            h.p.class(shared.action).children(from),
          ),
    );
  },
});
