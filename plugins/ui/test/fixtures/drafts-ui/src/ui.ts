import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { Draft, Drafts, UiPlugin } from "@usepico/ui/client";

class DraftList extends Feature.Service<DraftList>()("acme/drafts-ui/list", {
  props: Schema.Struct({}),
}) {}

class Unsent extends Query.StreamService<Unsent>()("acme/drafts-ui/Unsent", {
  success: Schema.Array(Draft),
}) {}

const unsent = Unsent.toLayer(Drafts.useSync((drafts) => () => drafts.all));

const lineOf = ({ text, images }: Draft) =>
  [text.split("\n")[0], ...images.map(({ name }) => `[${name}]`)].join(" ").trim();

const DraftListView = Html.component({
  name: "DraftList",
  props: DraftList.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { unsent: { query: Unsent, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.ul.attr("aria-label", "Drafts").children(
      ...AsyncResult.getOrElse(h.queries.unsent, () => [])
        .filter((draft) => lineOf(draft) !== "")
        .map((draft) => h.li.key(draft.session).children(`${draft.session}: ${lineOf(draft)}`)),
    ),
});

export default UiPlugin.define(UiPlugin.api("acme/drafts-ui", { features: [DraftList] }), {
  features: DraftList.toLayer(DraftListView).pipe(Layer.provide(unsent)),
  tabs: [DraftList],
  sidebars: [DraftList],
});
