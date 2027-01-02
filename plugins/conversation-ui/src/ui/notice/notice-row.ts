import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { RowView, rowTypes } from "../../api.ts";
import { splitNotice } from "../../outline.ts";
import { icon } from "@usepico/ui/client";
import { textLine } from "../row-list.ts";
import { contentProblem, missingText, StepsContent } from "../steps-content.ts";
import shared from "../row-views.module.css";
import styles from "./notice-row.module.css";

const NoticeData = Schema.Union([
  Schema.Struct({ from: Schema.String, text: Schema.String }),
  Schema.Struct({ from: Schema.String, firstLine: Schema.String }),
]);

const decodeNotice = Schema.decodeUnknownOption(NoticeData);

const ToggleMessage = UiSchema.TaggedEnum({ Toggled: {} });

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
    const { first = "Empty notice", rest } =
      "text" in data ? splitNotice(data.text) : { first: data.firstLine, rest: undefined };
    const from = `from ${data.from}`;
    const bell = icon(h, "bell", shared.icon, styles.bell, styles.mark);
    if (rest === undefined && "text" in data)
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
          h.span
            .class(styles.first)
            .attr("data-testid", "conversation-ui/notice-first-line")
            .children(first),
          icon(h, "chevron-right", shared.icon, shared.chevron, styles.mark),
        ),
      model.open &&
        h.div.class(shared.detail).children(
          rest !== undefined
            ? [
                h.pre.class(shared.block, styles.body).children(rest),
                h.p.class(shared.action).children(from),
              ]
            : StepsContent(h, {
                key: "content",
                props: { seqs: h.props.row.seqs },
                view: ({ request, retry }) =>
                  h.div.children(
                    h.p
                      .class(shared.action)
                      .children(missingText({ loading: request?._tag === "Loading" })),
                    contentProblem(h, request, retry),
                    h.p.class(shared.action).children(from),
                  ),
              }),
        ),
    );
  },
});
