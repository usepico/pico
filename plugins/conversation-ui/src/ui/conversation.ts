import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Mark } from "@usepico/unread/api";
import { Drafts, EntriesFailed, Layout } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Conversation, ConversationUi, NewWorkspace, Row } from "../api.ts";
import { seedRows } from "../rows.ts";
import { type Look, lookedAt } from "../seen/look.ts";
import styles from "./conversation.module.css";
import { HeldEntries } from "./held-entries.ts";
import { Choose, NewHeading, WorkspaceChoice } from "./new-page.ts";
import { Page, PageOf } from "./page.ts";
import { KeepInPlace, SlideOnSend } from "./motion.ts";
import { Listed, Newest, Read, WatchSight } from "../seen/ui.ts";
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
  NeedsWorkspace: {},
  AskEnded: {},
  Ready: {},
  Saw: { seen: Schema.Boolean },
  Held: { newest: Schema.NullOr(Seq) },
  Listed: {
    n: Schema.Int,
    rows: Schema.NullOr(
      Schema.Array(Schema.Struct({ session: SessionId, mark: Mark, readThrough: Seq })),
    ),
  },
  Answered: { through: Seq, answered: Schema.Boolean },
});

const readOf = (session: SessionId, through: Seq) =>
  Read.make({ session, through }).pipe(
    Command.map((answered) => ConversationMessage.Answered({ through, answered })),
  );

// The column of rows is drawn, so its mount keeps saying what the user sees, only for a Session page with
// rows. The mount stops saying anything when the column goes, so what it said last does not stand then.
const lookOf = ({
  model,
  queries,
}: {
  readonly model: Omit<Look, "column">;
  readonly queries: {
    readonly rows: AsyncResult.AsyncResult<unknown, unknown>;
    readonly page: AsyncResult.AsyncResult<Page, unknown>;
  };
}): Look => ({
  ...model,
  column:
    AsyncResult.isSuccess(queries.rows) &&
    AsyncResult.getOrElse(queries.page, () => Page.Session())._tag === "Session",
});

export const ConversationView = Html.component({
  name: "Conversation",
  props: Conversation.props,
  // seen: whether the user sees the end of the conversation; newest: the seq of the newest entry held;
  // row: the mark pico/unread gives the session, null with no mark or with pico/unread off; sent: the
  // newest seq reported, until pico answers that it could not take it; listed: the count of the last list;
  // sentAfter: listed when the report went, so that a list that came after a report that failed tries it
  // again.
  // creating: the form for a new workspace is open; ask: whether the composer asked for a workspace to send
  // to, and so whether the menu or the form is open for it, or its workspace is on its way to the draft.
  model: Schema.Struct({
    creating: Schema.Boolean,
    ask: Schema.Literals(["no", "asking", "choosing"]),
    seen: Schema.Boolean,
    newest: Schema.NullOr(Seq),
    row: Schema.NullOr(Schema.Struct({ mark: Mark, readThrough: Seq })),
    sent: Schema.NullOr(Seq),
    listed: Schema.Int,
    sentAfter: Schema.Int,
  }),
  message: ConversationMessage,
  queries: {
    newest: {
      query: Newest,
      args: ($) => ({ session: $.props.session }),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (newest) => ConversationMessage.Held({ newest }),
        }),
    },
    listed: {
      query: Listed,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: ({ n, rows }) => ConversationMessage.Listed({ n, rows }),
        }),
    },
    rows: { query: Rows, args: ($) => ({ session: $.props.session }) },
    page: { query: PageOf, args: ($) => ({ session: $.props.session }) },
  },
}).make({
  init: () => ({
    creating: false,
    ask: "no",
    seen: false,
    newest: null,
    row: null,
    sent: null,
    listed: 0,
    sentAfter: 0,
  }),
  update: {
    ClickedUndo: ($) =>
      $.run(
        Restore.make({ session: $.props.session }).pipe(
          Command.map(() => ConversationMessage.Ready()),
        ),
      ),
    AskedForNewWorkspace: ($) => $.evolve({ creating: true }),
    ClosedNewWorkspace: ($) => $.evolve({ creating: false, ask: "no" }),
    NeedsWorkspace: ($) => $.evolve({ ask: $.model.ask === "no" ? "asking" : $.model.ask }),
    AskEnded: ($) => $.evolve({ ask: "no" }),
    CreatedWorkspace: ($, { workspace }) =>
      $.evolve({ creating: false, ask: $.model.ask === "no" ? "no" : "choosing" }).run(
        Choose.make({ session: $.props.session, workspace }).pipe(
          Command.map(() => ConversationMessage.Ready()),
        ),
      ),
    Saw: ($, { seen }) => {
      const { patch, through } = lookedAt(lookOf($), { seen });
      return through === null
        ? $.evolve(patch)
        : $.evolve(patch).run(readOf($.props.session, through));
    },
    Held: ($, { newest }) => {
      const { patch, through } = lookedAt(lookOf($), { newest });
      return through === null
        ? $.evolve(patch)
        : $.evolve(patch).run(readOf($.props.session, through));
    },
    Listed: ($, { n, rows }) => {
      const found = rows?.find((each) => each.session === $.props.session);
      const row = found === undefined ? null : { mark: found.mark, readThrough: found.readThrough };
      const { patch, through } = lookedAt(lookOf($), { row, listed: n });
      return through === null
        ? $.evolve(patch)
        : $.evolve(patch).run(readOf($.props.session, through));
    },
    // A report that failed goes again when a list came after it went, as the next connection brings one,
    // and otherwise waits for the next list, entry or look.
    Answered: ($, { through, answered }) => {
      if (answered || $.model.sent !== through) return $.model;
      if ($.model.listed <= $.model.sentAfter) return $.evolve({ sent: null });
      const again = lookedAt(lookOf($), { sent: null });
      return again.through === null
        ? $.evolve(again.patch)
        : $.evolve(again.patch).run(readOf($.props.session, again.through));
    },
    // The tab is there, so this only gives the focus to its message field, as opening the draft does.
    Ready: ($) =>
      $.evolve({ ask: "no" }).run(
        Layout.open(Conversation, { session: $.props.session }, { where: "replace" }),
      ),
  },
  view: (h, { creating, ask }) => {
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
              .onMount(WatchSight().pipe(Mount.map((seen) => ConversationMessage.Saw({ seen }))))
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
            props: { session, asking: ask !== "no" },
            onEmit: { NeedsWorkspace: () => ConversationMessage.NeedsWorkspace() },
            fallback: () => status("The message field is not available"),
          }),
        page._tag === "New" &&
          WorkspaceChoice(h, {
            key: "workspace",
            props: { session, workspace: page.workspace, creating, asking: ask === "asking" },
            onEmit: {
              AskedForNew: () => ConversationMessage.AskedForNewWorkspace(),
              Chose: () => ConversationMessage.AskEnded(),
              Dismissed: () => ConversationMessage.AskEnded(),
            },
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
