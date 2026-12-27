import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { Draft, Drafts, Layout, UiPlugin } from "@usepico/ui/client";

class DraftList extends Feature.Service<DraftList>()("acme/drafts-ui/list", {
  props: Schema.Struct({}),
}) {}

class OneDraft extends Feature.Service<OneDraft>()("acme/drafts-ui/draft", {
  props: Schema.Struct({ session: SessionId }),
}) {}

class Unsent extends Query.StreamService<Unsent>()("acme/drafts-ui/Unsent", {
  success: Schema.Array(Draft),
}) {}

const unsent = Unsent.toLayer(Drafts.useSync((drafts) => () => drafts.all));

const lineOf = ({ text, images }: Draft) =>
  [text.split("\n")[0], ...images.map(({ name }) => `[${name}]`)].join(" ").trim();

const nameOf = (all: ReadonlyArray<Draft>, session: SessionId) =>
  all.filter((draft) => draft.session === session).map(lineOf)[0] ?? "No draft";

const draftName = ({ session }: { readonly session: SessionId }) =>
  Stream.unwrap(Drafts.useSync((drafts) => drafts.all)).pipe(
    Stream.map((all) => nameOf(all, session)),
  );

const ListMessage = UiSchema.TaggedEnum({ Clicked: { session: SessionId } });

const DraftListView = Html.component({
  name: "DraftList",
  props: DraftList.props,
  model: Schema.Struct({}),
  message: ListMessage,
  queries: { unsent: { query: Unsent, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {
    Clicked: ($, { session }) => $.run(Layout.open(OneDraft, { session }, { where: "beside" })),
  },
  view: (h) =>
    h.ul.attr("aria-label", "Drafts").children(
      ...AsyncResult.getOrElse(h.queries.unsent, () => [])
        .filter((draft) => lineOf(draft) !== "")
        .map((draft) =>
          h.li
            .key(draft.session)
            .children(
              h.button
                .on("click", ListMessage.Clicked({ session: draft.session }))
                .children(`${draft.session}: ${lineOf(draft)}`),
            ),
        ),
    ),
});

const OneDraftView = Html.component({
  name: "OneDraft",
  props: OneDraft.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { unsent: { query: Unsent, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.p(
      nameOf(
        AsyncResult.getOrElse(h.queries.unsent, () => []),
        h.props.session,
      ),
    ),
});

const DraftsUi = UiPlugin.api("acme/drafts-ui", { features: [DraftList, OneDraft] });

export default UiPlugin.define(DraftsUi, {
  features: Layer.mergeAll(DraftList.toLayer(DraftListView), OneDraft.toLayer(OneDraftView)).pipe(
    Layer.provide(unsent),
  ),
  tabs: [DraftList],
  sidebars: [DraftList],
  titles: [UiPlugin.title(DraftList, "Drafts"), UiPlugin.title(OneDraft, draftName)],
});
