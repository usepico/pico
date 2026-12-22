// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import {
  Conversation,
  ConversationUi,
  type Row,
  RowList,
  RowView,
} from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const kept = ConversationUi.hooks.rows.on("filter", (rows) =>
  rows.filter((row: Row) => row.type !== "pico/conversation-ui/entry"),
);
// @ts-expect-error a rows handler that answers a number
export const counted = ConversationUi.hooks.rows.on("filter", (rows) => rows.length);

declare const conversation: Layer.Layer<Conversation>;
declare const rowList: Layer.Layer<RowList>;

export const withoutRowViews = UiPlugin.define(ConversationUi, {
  // @ts-expect-error features without the RowViews of conversation-ui's own row types
  features: conversation,
});

const Notes = RowView("acme/notes-ui/notes");
const NotesUi = UiPlugin.api("acme/notes-ui", { features: [Notes] });
declare const notesRow: Component.Mountable<{ readonly row: Row }, never>;
const otherView = RowView("acme/notes-ui/other").toLayer(notesRow);

export const wrongView = UiPlugin.define(NotesUi, {
  // @ts-expect-error a RowView of another type than the api names
  features: otherView,
});
export const unused = rowList;

const Digest = RowView("acme/digest-ui/digest");
const DigestView = Html.component({
  name: "Digest",
  props: Digest.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      Notes.render(h, { props: { row: h.props.row }, fallback: () => h.p("…") }),
      RowList.render(h, { props: { rows: [h.props.row] }, fallback: () => h.p("…") }),
    ),
});

export const rendersOtherViews = UiPlugin.define(
  UiPlugin.api("acme/digest-ui", { features: [Digest] }),
  { features: Digest.toLayer(DigestView) },
);
