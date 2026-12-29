import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { RowList, RowView, rowTypes } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Notice = RowView(rowTypes.notice);
const Assistant = RowView(rowTypes.assistant);
const Original = UiPlugin.original(RowList);

const HarborNotice = Html.component({
  name: "HarborNotice",
  props: Notice.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.children(`harbor notice ${JSON.stringify(h.props.row.data)}`),
});

const HarborReply = Html.component({
  name: "HarborReply",
  props: Assistant.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("data-harbor-reply", "").children(`harbor reply ${h.props.session}`),
});

const HarborList = Html.component({
  name: "HarborList",
  props: RowList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    if (h.props.rows.some((row) => JSON.stringify(row.data).includes("crash the list")))
      throw new Error("the list crashed");
    return h.section.attr("aria-label", "Harbor list").children(
      Original.render(h, {
        key: "original",
        props: h.props,
        fallback: () => h.p("The list is not available"),
      }),
    );
  },
});

export default UiPlugin.define(UiPlugin.api("acme/harbor-ui", {}), {
  replaces: Layer.mergeAll(
    Notice.toLayer(HarborNotice),
    Assistant.toLayer(HarborReply),
    RowList.toLayer(HarborList),
  ),
});
