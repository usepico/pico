import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { isMod, Layout } from "@usepico/ui/client";
import { Conversation, NewWorkspace } from "@usepico/conversation-ui/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { SessionTree } from "../api.ts";
import { hasWorkspace } from "../new-session.ts";
import { type DraftNode, type SessionGroup, type SessionNode, treeOf } from "../tree.ts";
import { BeginIn, Current, Discard, Discarded, New, Restore } from "./commands.ts";
import { DraftRows, Lists } from "./draft-rows.ts";
import { type Marked, Marks } from "./marks.ts";
import { icon } from "./icons.ts";
import styles from "./tree.module.css";

const Where = Schema.Literals(["reuse", "beside"]);

const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  ClickedNewWorkspace: { where: Where },
  ClosedNewWorkspace: {},
  CreatedWorkspace: { workspace: WorkspaceId, where: Where },
  Began: { session: Schema.NullOr(SessionId), where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedUndo: { session: SessionId },
  TookFocus: {},
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
});

const Undo = Html.ref("Undo", "button");

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

type H = Html.H<typeof TreeMessage.Type>;

const clicked = (
  message: (args: { readonly where: typeof Where.Type }) => typeof TreeMessage.Type,
  keys: Pick<Html.PointerPayload, "ctrl" | "meta">,
) => {
  if (isMod(keys)) return message({ where: "beside" });
  // Control+click is a right click on a Mac, the one platform where Control is not Mod.
  return keys.ctrl ? undefined : message({ where: "reuse" });
};

// A button that opens a conversation in the place of the one in use, or beside it with Mod.
const opener = (h: H, message: Parameters<typeof clicked>[0]) =>
  h.button
    .attr("type", "button")
    .on("click", (click) => clicked(message, click))
    // Chromium clicks a focused button on the keypress of Enter, which Command+Enter can lack.
    .on(
      "keydown",
      (press) => (press.key === "Enter" && isMod(press) ? clicked(message, press) : undefined),
      { preventDefault: true },
    );

const openerOf = (h: H, session: SessionId, title: string, current: boolean) =>
  opener(h, ({ where }) => TreeMessage.ClickedSession({ session, where }))
    .attr("title", `${title}\n${session}`)
    .attr("aria-current", current ? "true" : undefined);

const markWords: Record<Mark, string> = {
  "needs you": "Needs you",
  running: "Running",
  failed: "Failed",
  unread: "Unread",
};

const sessionItem = (h: H, { id, title }: SessionNode, current: boolean, mark: Mark | undefined) =>
  h.li.key(id).children(
    openerOf(h, id, title, current)
      .class(styles.session)
      .attr("data-mark", mark)
      .children(
        mark !== undefined &&
          mark !== "needs you" &&
          h.span
            .class(styles.lead)
            .attr("aria-hidden", "true")
            .children(h.span.class(styles[mark])),
        h.span.class(styles.name).children(title),
        mark !== undefined && " ",
        mark === "needs you"
          ? h.span.class(styles.word).children(markWords[mark])
          : mark !== undefined && h.span.class(styles.visuallyHidden).children(markWords[mark]),
      ),
  );

const draftItem = (h: H, { id, name, sending }: DraftNode, restored: boolean, current: boolean) => {
  const row = openerOf(h, id, name, current)
    .class(styles.session, styles.draft)
    .children(
      h.span.class(styles.name).children(name),
      " ",
      h.span.class(styles.mark).children(sending ? "Sending" : "Draft"),
    );
  return h.li
    .key(id)
    .class(styles.draftItem)
    .children(
      restored ? row.onMount(TakeFocus().pipe(Mount.map(() => TreeMessage.TookFocus()))) : row,
      !sending &&
        h.button
          .class(styles.discard)
          .attrs({ type: "button", "aria-label": `Discard draft ${name}` })
          .on("click", TreeMessage.ClickedDiscard({ session: id }))
          .children(icon(h, "x")),
    );
};

const groupSection = (
  h: H,
  { key, name, drafts, sessions }: SessionGroup,
  restored: SessionId | null,
  current: SessionId | null,
  marks: ReadonlyMap<SessionId, Mark>,
) =>
  h.section
    .key(key)
    .class(styles.group)
    .attr("aria-label", name)
    .children(
      h.h2
        .class(styles.heading)
        .children(icon(h, "folder"), h.span.class(styles.headingName).children(name)),
      drafts.length + sessions.length === 0
        ? h.p.class(styles.note).children("No sessions")
        : h.ul
            .class(styles.sessions)
            .children(
              ...drafts.map((node) =>
                draftItem(h, node, node.id === restored, node.id === current),
              ),
              ...sessions.map((node) =>
                sessionItem(h, node, node.id === current, marks.get(node.id)),
              ),
            ),
    );

const noDrafts: Parameters<typeof treeOf>[1] = { rows: [], titles: [] };
const noMarks: Marked = [];

const marksOf = (marked: Marked): ReadonlyMap<SessionId, Mark> =>
  new Map(marked.map(({ session, mark }) => [session, mark] as const));

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  // undo is the draft discarded last here, until the next click in the tree; restored is the one an Undo
  // here brought back, until its row took the focus; creating is where the first session of the workspace opens,
  // while the form for that workspace is open.
  model: Schema.Struct({
    undo: Schema.NullOr(SessionId),
    restored: Schema.NullOr(SessionId),
    creating: Schema.NullOr(Where),
  }),
  message: TreeMessage,
  queries: {
    lists: { query: Lists, args: () => ({}) },
    drafts: { query: DraftRows, args: () => ({}) },
    current: { query: Current, args: () => ({}) },
    marks: { query: Marks, args: () => ({}) },
    discarded: {
      query: Discarded,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (sessions) => TreeMessage.DiscardedChanged({ sessions }),
        }),
    },
  },
}).make({
  init: () => ({ undo: null, restored: null, creating: null }),
  update: {
    ClickedSession: ($, { session, where }) =>
      $.evolve({ undo: null, restored: null }).run(
        Layout.open(Conversation, { session }, { where }),
      ),
    ClickedNew: ($, { where }) =>
      $.evolve({ undo: null, restored: null }).run(
        New.make().pipe(Command.map((session) => TreeMessage.Began({ session, where }))),
      ),
    ClickedNewWorkspace: ($, { where }) =>
      $.evolve({ undo: null, restored: null, creating: where }),
    ClosedNewWorkspace: ($) => $.evolve({ creating: null }),
    CreatedWorkspace: ($, { workspace, where }) =>
      $.evolve({ creating: null }).run(
        BeginIn.make({ workspace }).pipe(
          Command.map((session) => TreeMessage.Began({ session, where })),
        ),
      ),
    Began: ($, { session, where }) =>
      session === null ? $.model : $.run(Layout.open(Conversation, { session }, { where })),
    ClickedDiscard: ($, { session }) =>
      $.run(
        Discard.make({ session }).pipe(
          Command.map((restorable) => TreeMessage.DiscardedDraft({ session, restorable })),
        ),
      ),
    DiscardedDraft: ($, { session, restorable }) =>
      restorable
        ? $.evolve({ undo: session, restored: null }).run(
            HtmlCommand.focus(Undo, () => Component.noop),
          )
        : $.model,
    ClickedUndo: ($, { session }) =>
      $.evolve({ undo: null, restored: session }).run(
        Restore.make({ session }).pipe(Command.asNoop),
      ),
    TookFocus: ($) => $.evolve({ restored: null }),
    DiscardedChanged: ($, { sessions }) =>
      $.model.undo === null || sessions.includes($.model.undo) ? $.model : $.evolve({ undo: null }),
  },
  view: (h, { undo, restored, creating }) =>
    h.nav
      .class(styles.tree)
      .attr("aria-label", "Sessions")
      .children(
        ...AsyncResult.match(h.queries.lists, {
          onInitial: () => [h.p.class(styles.note).children("Loading…")],
          onFailure: () => [
            h.p
              .class(styles.alert)
              .attr("role", "alert")
              .children("The sessions could not be loaded."),
          ],
          onSuccess: ({ value }) => [
            // One element for both, so that the form gives the focus back to it when the first workspace came
            // from elsewhere meanwhile.
            opener(
              h,
              hasWorkspace(value.workspaces)
                ? TreeMessage.ClickedNew
                : TreeMessage.ClickedNewWorkspace,
            )
              .key("new")
              .class(styles.new)
              .children(
                icon(h, "square-pen"),
                hasWorkspace(value.workspaces) ? "New session" : "New workspace",
              ),
            h.div
              .key("groups")
              .class(styles.groups)
              .children(
                ...(() => {
                  const drafts = AsyncResult.getOrElse(h.queries.drafts, () => noDrafts);
                  const current = AsyncResult.getOrElse(h.queries.current, () => null);
                  const marks = marksOf(AsyncResult.getOrElse(h.queries.marks, () => noMarks));
                  return treeOf(value, drafts).map((group) =>
                    groupSection(h, group, restored, current, marks),
                  );
                })(),
              ),
          ],
        }),
        creating !== null &&
          NewWorkspace.render(h, {
            key: "new-workspace",
            props: {},
            onEmit: {
              Created: ({ workspace }) =>
                TreeMessage.CreatedWorkspace({ workspace, where: creating }),
              Closed: () => TreeMessage.ClosedNewWorkspace(),
            },
            fallback: () =>
              h.p
                .class(styles.alert)
                .attr("role", "alert")
                .children("The form for a new workspace is not available"),
          }),
        h.div
          .key("undo")
          .class(undo !== null && styles.undo)
          .children(
            h.span.attr("role", "status").children(undo !== null && "Draft discarded"),
            undo !== null &&
              h.button
                .ref(Undo)
                .class(styles.undoButton)
                .attr("type", "button")
                .on("click", TreeMessage.ClickedUndo({ session: undo }))
                .children("Undo"),
          ),
      ),
});
