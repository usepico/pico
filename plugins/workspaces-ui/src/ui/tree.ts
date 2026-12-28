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
import * as ContextMenu from "effect/ui/kit/ContextMenu";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { isMod, Layout } from "@usepico/ui/client";
import { Conversation, NewWorkspace } from "@usepico/conversation-ui/api";
import { Workspace, WorkspaceId } from "@usepico/workspaces/api";
import { EditWorkspace, SessionTree } from "../api.ts";
import { hasWorkspace } from "../new-session.ts";
import { type DraftNode, type SessionGroup, type SessionNode, treeOf } from "../tree.ts";
import { Archived, withoutArchived } from "./archived.ts";
import { BeginIn, Current, Discard, Discarded, New, Restore } from "./commands.ts";
import { confirmArchive } from "./confirm-archive.ts";
import { DraftRows, Lists } from "./draft-rows.ts";
import { type Marked, Marks } from "./marks.ts";
import { icon } from "./icons.ts";
import { CopyId, IsRunning, SetArchived, SetWorkspaceArchived } from "./menu-commands.ts";
import { failure, Notice, noticeView, said, Undo, undoable, UndoButton } from "./notice.ts";
import { Choice, choiceOf, itemsOf, menuOf, Target, targetOf, triggerOf } from "./row-menu.ts";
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
  ClickedUndo: { undo: Undo },
  TookFocus: {},
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
  OpenedMenu: { target: Schema.NullOr(Target) },
  ClosedMenu: {},
  PickedChoice: { choice: Choice },
  Checked: { session: SessionId, title: Schema.String, running: Schema.Boolean },
  CancelledArchive: {},
  ConfirmedArchive: {},
  Noticed: { notice: Notice },
  ClosedEdit: {},
});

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

// Chromium clicks a focused button on the keypress of Enter, which Command+Enter can lack.
const opensOnEnter = (message: Parameters<typeof clicked>[0]) => ({
  handler: (press: Html.KeyPayload) =>
    press.key === "Enter" && isMod(press) ? clicked(message, press) : undefined,
  options: { preventDefault: true } as const,
});

// A button that opens a conversation in the place of the one in use, or beside it with Mod.
const opener = (h: H, message: Parameters<typeof clicked>[0]) => {
  const { handler, options } = opensOnEnter(message);
  return h.button
    .attr("type", "button")
    .on("click", (click) => clicked(message, click))
    .on("keydown", handler, options);
};

// A row's keydown is heard on the element around it, as a row that handles keydown itself stops the
// Menu key from reaching that element.
const rowOpens = (session: SessionId) =>
  opensOnEnter(({ where }) => TreeMessage.ClickedSession({ session, where }));

const openerOf = (h: H, session: SessionId, title: string, current: boolean) =>
  h.button
    .attr("type", "button")
    .on("click", (click) =>
      clicked(({ where }) => TreeMessage.ClickedSession({ session, where }), click),
    )
    .attr("title", `${title}\n${session}`)
    .attr("aria-current", current ? "true" : undefined);

const markWords: Record<Mark, string> = {
  "needs you": "Needs you",
  running: "Running",
  failed: "Failed",
  unread: "Unread",
};

// The element that opens a menu with a right click, the Menu key or a long press, around the row's button.
type Trigger = (
  target: Target,
  opens?: ReturnType<typeof rowOpens>,
) => ReturnType<H["div"]["attr"]>;

const sessionItem = (
  h: H,
  trigger: Trigger,
  { id, title }: SessionNode,
  current: boolean,
  mark: Mark | undefined,
) =>
  h.li.key(id).children(
    trigger({ _tag: "Session", id }, rowOpens(id)).children(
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
    ),
  );

const draftItem = (
  h: H,
  trigger: Trigger,
  { id, name, sending }: DraftNode,
  restored: boolean,
  current: boolean,
) => {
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
      trigger({ _tag: "Draft", id }, rowOpens(id)).children(
        restored ? row.onMount(TakeFocus().pipe(Mount.map(() => TreeMessage.TookFocus()))) : row,
      ),
      !sending &&
        h.button
          .class(styles.discard)
          .attrs({ type: "button", "aria-label": `Discard draft ${name}` })
          .on("click", TreeMessage.ClickedDiscard({ session: id }))
          .children(icon(h, "x")),
    );
};

const isWorkspace = Schema.is(WorkspaceId);

const groupSection = (
  h: H,
  trigger: Trigger,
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
      (isWorkspace(key) ? trigger({ _tag: "Workspace", id: key }) : h.div).children(
        h.h2
          .class(styles.heading)
          .children(icon(h, "folder"), h.span.class(styles.headingName).children(name)),
      ),
      drafts.length + sessions.length === 0
        ? h.p.class(styles.note).children("No sessions")
        : h.ul
            .class(styles.sessions)
            .children(
              ...drafts.map((node) =>
                draftItem(h, trigger, node, node.id === restored, node.id === current),
              ),
              ...sessions.map((node) =>
                sessionItem(h, trigger, node, node.id === current, marks.get(node.id)),
              ),
            ),
    );

const noDrafts: Parameters<typeof treeOf>[1] = { rows: [], titles: [] };
const noMarks: Marked = [];
const noArchived: ReadonlyArray<SessionId> = [];

const focusUndo = HtmlCommand.focus(UndoButton, () => Component.noop);

const noticed = (notice: Notice) => TreeMessage.Noticed({ notice });

const archiveSession = (session: SessionId, title: string) =>
  SetArchived.make({ session, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${title}`, { _tag: "Session", session, label: title })),
      onFailure: (why) => noticed(failure(`Could not archive ${title}: ${why}`)),
    }),
  );

const archiveWorkspace = ({ id, name }: Workspace) =>
  SetWorkspaceArchived.make({ workspace: id, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${name}`, { _tag: "Workspace", workspace: id, label: name })),
      onFailure: (why) => noticed(failure(`Could not archive ${name}: ${why}`)),
    }),
  );

const copyId = (session: SessionId) =>
  CopyId.make({ session }).pipe(
    Command.match({
      onSuccess: () => noticed(said("Copied the session ID")),
      onFailure: (why) => noticed(failure(`Could not copy the session ID: ${why}`)),
    }),
  );

const visibleGroups = (
  lists: Parameters<typeof treeOf>[0],
  drafts: Parameters<typeof treeOf>[1],
  archived: ReadonlyArray<SessionId>,
) => withoutArchived(treeOf(lists, drafts), new Set(archived));

const marksOf = (marked: Marked): ReadonlyMap<SessionId, Mark> =>
  new Map(marked.map(({ session, mark }) => [session, mark] as const));

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  // restored is the draft an Undo here brought back, until its row took the focus; creating is where the first
  // session of the workspace opens, while the form for that workspace is open. The menu keeps its target while
  // it closes, as its entries stay drawn until then. confirming is the running session whose archiving waits
  // for the user.
  model: Schema.Struct({
    notice: Schema.NullOr(Notice),
    restored: Schema.NullOr(SessionId),
    creating: Schema.NullOr(Where),
    menu: Schema.Struct({ open: Schema.Boolean, target: Schema.NullOr(Target) }),
    editing: Schema.NullOr(
      Schema.Struct({ workspace: Workspace, mode: Schema.Literals(["name", "folders"]) }),
    ),
    confirming: Schema.NullOr(Schema.Struct({ session: SessionId, title: Schema.String })),
  }),
  message: TreeMessage,
  queries: {
    lists: { query: Lists, args: () => ({}) },
    drafts: { query: DraftRows, args: () => ({}) },
    current: { query: Current, args: () => ({}) },
    marks: { query: Marks, args: () => ({}) },
    archived: { query: Archived, args: () => ({}) },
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
  init: () => ({
    notice: null,
    restored: null,
    creating: null,
    menu: { open: false, target: null },
    editing: null,
    confirming: null,
  }),
  update: {
    ClickedSession: ($, { session, where }) =>
      $.evolve({ notice: null, restored: null }).run(
        Layout.open(Conversation, { session }, { where }),
      ),
    ClickedNew: ($, { where }) =>
      $.evolve({ notice: null, restored: null }).run(
        New.make().pipe(Command.map((session) => TreeMessage.Began({ session, where }))),
      ),
    ClickedNewWorkspace: ($, { where }) =>
      $.evolve({ notice: null, restored: null, creating: where }),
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
        ? $.evolve({
            notice: undoable("Draft discarded", { _tag: "Draft", session }),
            restored: null,
          }).run(focusUndo)
        : $.model,
    ClickedUndo: ($, { undo }) => {
      const again = (label: string) => (why: string) =>
        noticed(failure(`Could not undo archiving ${label}: ${why}`, undo));
      switch (undo._tag) {
        case "Draft":
          return $.evolve({ notice: null, restored: undo.session }).run(
            Restore.make({ session: undo.session }).pipe(Command.asNoop),
          );
        case "Session":
          return $.evolve({ notice: null }).run(
            SetArchived.make({ session: undo.session, archived: false }).pipe(
              Command.match({ onSuccess: () => Component.noop, onFailure: again(undo.label) }),
            ),
          );
        case "Workspace":
          return $.evolve({ notice: null }).run(
            SetWorkspaceArchived.make({ workspace: undo.workspace, archived: false }).pipe(
              Command.match({ onSuccess: () => Component.noop, onFailure: again(undo.label) }),
            ),
          );
      }
    },
    TookFocus: ($) => $.evolve({ restored: null }),
    DiscardedChanged: ($, { sessions }) => {
      const { notice } = $.model;
      return notice?.undo?._tag !== "Draft" || sessions.includes(notice.undo.session)
        ? $.model
        : $.evolve({ notice: null });
    },
    OpenedMenu: ($, { target }) =>
      target === null ? $.model : $.evolve({ menu: { open: true, target } }),
    ClosedMenu: ($) => $.evolve({ menu: { ...$.model.menu, open: false } }),
    PickedChoice: ($, { choice }) => {
      const { target } = $.model.menu;
      if (target === null) return $.model;
      const lists = AsyncResult.getOrElse($.queries.lists, () => null);
      const drafts = AsyncResult.getOrElse($.queries.drafts, () => noDrafts);
      const archived = AsyncResult.getOrElse($.queries.archived, () => noArchived);
      const groups = lists === null ? [] : visibleGroups(lists, drafts, archived);
      if (target._tag === "Workspace") {
        const workspace = lists?.workspaces.find(
          (each) => each.workspace.id === target.id,
        )?.workspace;
        if (workspace === undefined) return $.model;
        return choice === "archive"
          ? $.evolve({ notice: null }).run(archiveWorkspace(workspace))
          : $.evolve({ editing: { workspace, mode: choice === "rename" ? "name" : "folders" } });
      }
      const session = target.id;
      if (choice === "open")
        return $.evolve({ notice: null, restored: null }).run(
          Layout.open(Conversation, { session }, { where: "beside" }),
        );
      if (choice === "copy") return $.run(copyId(session));
      const title =
        groups.flatMap((group) => group.sessions).find(({ id }) => id === session)?.title ??
        "the session";
      return $.evolve({ notice: null }).run(
        IsRunning.make({ session }).pipe(
          Command.match({
            onSuccess: (running) => TreeMessage.Checked({ session, title, running }),
            onFailure: (why) =>
              TreeMessage.Noticed({ notice: failure(`Could not archive ${title}: ${why}`) }),
          }),
        ),
      );
    },
    Checked: ($, { session, title, running }) =>
      running
        ? $.evolve({ confirming: { session, title } })
        : $.run(archiveSession(session, title)),
    CancelledArchive: ($) => $.evolve({ confirming: null }),
    ConfirmedArchive: ($) => {
      const { confirming } = $.model;
      return confirming === null
        ? $.model
        : $.evolve({ confirming: null }).run(archiveSession(confirming.session, confirming.title));
    },
    Noticed: ($, { notice }) =>
      notice.undo === null ? $.evolve({ notice }) : $.evolve({ notice }).run(focusUndo),
    ClosedEdit: ($) => $.evolve({ editing: null }),
  },
  view: (h, { notice, restored, creating, menu, editing, confirming }) => {
    const drafts = AsyncResult.getOrElse(h.queries.drafts, () => noDrafts);
    const archived = AsyncResult.getOrElse(h.queries.archived, () => noArchived);
    const current = AsyncResult.getOrElse(h.queries.current, () => null);
    const marks = marksOf(AsyncResult.getOrElse(h.queries.marks, () => noMarks));
    return h.nav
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
            ContextMenu.ContextMenu(h, {
              key: "menu",
              props: { open: menu.open, items: itemsOf(menu.target) },
              onEmit: {
                RequestedOpen: ({ triggerId }) =>
                  TreeMessage.OpenedMenu({ target: targetOf(triggerId) }),
                RequestedClose: () => TreeMessage.ClosedMenu(),
                Picked: ({ value }) =>
                  Option.match(choiceOf(value), {
                    onNone: () => undefined,
                    onSome: (choice) => TreeMessage.PickedChoice({ choice }),
                  }),
                Highlighted: () => undefined,
                Settled: () => undefined,
              },
              view: (parts) =>
                h.div.class(styles.groups).children(
                  ...visibleGroups(value, drafts, archived).map((group) =>
                    groupSection(
                      h,
                      (target, opens) => {
                        // A row has its button to take the focus, and only a heading needs one of its own.
                          const row = h.div
                            .attr("id", triggerOf(target))
                            .attr("tabindex", target._tag === "Workspace" ? "0" : "-1");
                        return parts.trigger(
                          opens === undefined
                            ? row
                            : row.on("keydown", opens.handler, opens.options),
                        );
                      },
                      group,
                      restored,
                      current,
                      marks,
                    ),
                  ),
                  menuOf(h, parts, menu.target),
                ),
            }),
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
        editing !== null &&
          EditWorkspace.render(h, {
            key: "edit-workspace",
            props: editing,
            onEmit: { Closed: () => TreeMessage.ClosedEdit() },
            fallback: () =>
              h.p
                .class(styles.alert)
                .attr("role", "alert")
                .children("The form for a workspace is not available"),
          }),
        confirmArchive(h, {
          open: confirming !== null,
          cancelled: TreeMessage.CancelledArchive(),
          confirmed: TreeMessage.ConfirmedArchive(),
        }),
        noticeView(h, notice, (undo) => TreeMessage.ClickedUndo({ undo })),
      );
  },
});
