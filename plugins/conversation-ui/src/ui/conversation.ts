import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, EntriesFailed, Layout } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Conversation, ConversationUi, NewWorkspace, Row } from "../api.ts";
import { seedRows } from "../rows.ts";
import styles from "./conversation.module.css";
import { HeldEntries } from "./held-entries.ts";
import { Choose, NewHeading, WorkspaceChoice } from "./new-page.ts";
import { Page, PageOf } from "./page.ts";
import { KeepInPlace, SlideOnSend } from "./motion.ts";
import { RowListView } from "./row-list.ts";

class Rows extends Query.StreamService<Rows>()("pico/conversation-ui/Rows", {
  args: { session: SessionId },
  success: Schema.Array(Row),
  error: EntriesFailed,
}) {}

// The session's entries as seed rows, run through the rows hook each time entries arrive, each time
// the content of a steps row does, and each time the UI plugins change.
export const rows = Rows.toLayer(
  Effect.gen(function* () {
    const held = yield* HeldEntries;
    const runRows = yield* ConversationUi.hooks.rows.runner;
    return ({ session }: { readonly session: SessionId }) =>
      runRows(Stream.map(held.of(session), seedRows));
  }),
);

class Restore extends Command.Service<Restore>()("pico/conversation-ui/Restore", {
  args: { session: SessionId },
}) {}

export const restore = Restore.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session }) =>
        drafts.restore(session),
  ),
);

const ConversationMessage = UiSchema.TaggedEnum({
  ClickedUndo: {},
  AskedForNewWorkspace: {},
  ClosedNewWorkspace: {},
  CreatedWorkspace: { workspace: WorkspaceId },
  Ready: {},
});

export const ConversationView = Html.component({
  name: "Conversation",
  props: Conversation.props,
  model: Schema.Struct({ creating: Schema.Boolean }),
  message: ConversationMessage,
  queries: {
    rows: { query: Rows, args: ($) => ({ session: $.props.session }) },
    page: { query: PageOf, args: ($) => ({ session: $.props.session }) },
  },
}).make({
  init: () => ({ creating: false }),
  update: {
    ClickedUndo: ($) =>
      $.run(
        Restore.make({ session: $.props.session }).pipe(
          Command.map(() => ConversationMessage.Ready()),
        ),
      ),
    AskedForNewWorkspace: ($) => $.set({ creating: true }),
    ClosedNewWorkspace: ($) => $.set({ creating: false }),
    CreatedWorkspace: ($, { workspace }) =>
      $.set({ creating: false }).run(
        Choose.make({ session: $.props.session, workspace }).pipe(
          Command.map(() => ConversationMessage.Ready()),
        ),
      ),
    // The tab is there, so this only gives the focus to its message field, as opening the draft does.
    Ready: ($) =>
      $.run(Layout.open(Conversation, { session: $.props.session }, { where: "replace" })),
  },
  view: (h, { creating }) => {
    const { session } = h.props;
    const { rows } = h.queries;
    const page = AsyncResult.getOrElse(h.queries.page, () => Page.Session());
    const deleted = Option.exists(AsyncResult.error(rows), ({ _tag }) => _tag === "Deleted");
    const status = (text: string) => h.p.class(styles.status).children(text);
    const notLoaded = (why: string) =>
      h.p
        .class(styles.alert)
        .attr("role", "alert")
        .children(`The conversation could not be loaded: ${why}`);
    const content = Page.match(page, {
      New: ({ workspace }) => NewHeading(h, { key: "new", props: { workspace } }),
      Starting: () => status("Starting the session…").attr("role", "status"),
      Discarded: () =>
        h.div
          .class(styles.discarded)
          .children(
            status("This draft was discarded.").attr("role", "status"),
            h.button
              .class(styles.undo)
              .attr("type", "button")
              .on("click", ConversationMessage.ClickedUndo())
              .children("Undo"),
          ),
      Session: () =>
        AsyncResult.matchWithError(rows, {
          onInitial: () => status("Loading…"),
          onError: (failed) =>
            failed._tag === "Deleted"
              ? status("This session was deleted.").attr("role", "status")
              : notLoaded(failed.message),
          onDefect: (defect) => notLoaded(String(defect)),
          onSuccess: ({ value }) =>
            h.div
              .class(styles.column)
              .children(RowListView(h, { key: "rows", props: { rows: value } })),
        }),
    });
    return h.section
      .class(styles.conversation)
      .attr("aria-label", page._tag === "Session" ? `Session ${session}` : "New session")
      .attr("data-page", page._tag.toLowerCase())
      .onMount(SlideOnSend({ page: page._tag.toLowerCase() }))
      .children(
        h.div
          .class(styles.scroller)
          .attr("aria-label", "Conversation")
          .onMount(KeepInPlace())
          .children(content),
        // One key under one parent on every page, or a letter typed as the session starts would be lost.
        !deleted &&
          page._tag !== "Discarded" &&
          Composer.render(h, {
            key: "composer",
            props: { session },
            fallback: () => status("The message field is not available"),
          }),
        page._tag === "New" &&
          WorkspaceChoice(h, {
            key: "workspace",
            props: { session, workspace: page.workspace, creating },
            onEmit: () => ConversationMessage.AskedForNewWorkspace(),
          }),
        // Beside the page, so that what the user typed stays when the page changes under the form.
        creating &&
          NewWorkspace.render(h, {
            key: "new-workspace",
            props: {},
            onEmit: {
              Created: ({ workspace }) => ConversationMessage.CreatedWorkspace({ workspace }),
              Closed: () => ConversationMessage.ClosedNewWorkspace(),
            },
            fallback: () => status("The form for a new workspace is not available"),
          }),
      );
  },
});
