// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import {
  Conversation,
  ConversationUi,
  FooterView,
  type NewWorkspaceEvent,
  type Row,
  RowList,
  RowView,
} from "@usepico/conversation-ui/api";
import type { SessionId } from "@usepico/transcript/api";
import type { Composer } from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import type { WorkspaceId } from "@usepico/workspaces/api";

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
declare const notesRow: Component.Mountable<
  { readonly session: SessionId; readonly row: Row },
  never
>;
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
      Notes.render(h, {
        props: { session: h.props.session, row: h.props.row },
        fallback: () => h.p("…"),
      }),
      RowList.render(h, {
        props: { session: h.props.session, rows: [h.props.row] },
        fallback: () => h.p("…"),
      }),
    ),
});

export const rendersOtherViews = UiPlugin.define(
  UiPlugin.api("acme/digest-ui", { features: [Digest] }),
  { features: Digest.toLayer(DigestView) },
);

const User = RowView("pico/conversation-ui/user");
const Bubble = Html.component({
  name: "Bubble",
  props: User.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(h.props.row.key) });

export const restylesUser = UiPlugin.define(UiPlugin.api("acme/bubbles-ui", {}), {
  replaces: User.toLayer(Bubble),
});

const Session = Html.component({
  name: "Session",
  props: Schema.Struct({ session: Schema.Finite }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p(String(h.props.session)) });

// @ts-expect-error a Conversation whose session is a number, not a SessionId
const otherProps = Conversation.toLayer(Session);
export const replacesWithOtherProps = UiPlugin.define(UiPlugin.api("acme/fancy-chat-ui", {}), {
  replaces: otherProps,
});

// @ts-expect-error an api that lists conversation-ui's RowView of its own row type
export const listsConversationUis = UiPlugin.api("acme/bubbles-ui", { features: [User] });

type Created = Extract<typeof NewWorkspaceEvent.Type, { readonly _tag: "Created" }>;
export const idOfCreated = ({ workspace }: Created): WorkspaceId => workspace;

const gaugeView = FooterView("acme/gauge-ui/gauge");
declare const footerProps: typeof gaugeView.props.Type;
export const isLast: boolean = footerProps.last;

declare const editedIn: SessionId;
export const editOfTheFirstMessage: typeof Composer.props.Type = {
  session: editedIn,
  edit: { place: null },
};
