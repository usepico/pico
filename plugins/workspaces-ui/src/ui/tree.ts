import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as ContextMenu from "effect/ui/kit/ContextMenu";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { Layout } from "@usepico/ui/client";
import { Conversation, NewWorkspace } from "@usepico/conversation-ui/api";
import { Workspace } from "@usepico/workspaces/api";
import { SessionTree } from "../api.ts";
import { hasWorkspace } from "../new-session.ts";
import { type SessionLists, treeOf } from "../tree.ts";
import { Archived, withoutArchived } from "./archived.ts";
import { BeginIn, Current, Discard, Discarded, New, Restore } from "./commands.ts";
import { confirmArchive } from "./confirm-archive.ts";
import { EditWorkspace } from "./edit-workspace.ts";
import { DraftRows, Lists } from "./draft-rows.ts";
import { type Marked, Marks } from "./marks.ts";
import {
  archiveSession,
  archiveWorkspace,
  copyId,
  focusUndo,
  focusUndoIfFree,
  unarchive,
} from "./menu-actions.ts";
import { IsRunning } from "./menu-commands.ts";
import { icon } from "./icons.ts";
import { groupSection, opener, TreeMessage, Where } from "./rows.ts";
import { failure, Notice, noticeView, TreeRoot, undoable } from "./notice.ts";
import { choiceOf, itemsOf, menuOf, Target } from "./row-menu.ts";
import styles from "./tree.module.css";

const noDrafts: Parameters<typeof treeOf>[1] = { rows: [], titles: [] };
const noMarks: Marked = [];
const noArchived: ReadonlyArray<SessionId> = [];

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
    // The kit's long press does not stop the click that some browsers send once the finger lifts, and the menu is
    // already open then.
    ClickedSession: ($, { session, where }) =>
      $.model.menu.open
        ? $.model
        : $.evolve({ notice: null, restored: null }).run(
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
    ClickedUndo: ($, { undo }) =>
      undo._tag === "Draft"
        ? $.evolve({ notice: null, restored: undo.session }).run(
            Restore.make({ session: undo.session }).pipe(Command.asNoop),
          )
        : $.evolve({ notice: null }).run(unarchive(undo)),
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
      notice.undo === null ? $.evolve({ notice }) : $.evolve({ notice }).run(focusUndoIfFree),
    CheckedFocus: ($, { free }) => (free ? $.run(focusUndo) : $.model),
    ClosedEdit: ($) => $.evolve({ editing: null }),
  },
  view: (h, { notice, restored, creating, menu, editing, confirming }) => {
    const drafts = AsyncResult.getOrElse(h.queries.drafts, () => noDrafts);
    const archived = AsyncResult.getOrElse(h.queries.archived, () => noArchived);
    const current = AsyncResult.getOrElse(h.queries.current, () => null);
    const marks = marksOf(AsyncResult.getOrElse(h.queries.marks, () => noMarks));
    // Sessions that pico/loop has not yet told apart from the archived ones are not drawn.
    const lists =
      AsyncResult.isInitial(h.queries.archived) && AsyncResult.isSuccess(h.queries.lists)
        ? AsyncResult.initial<SessionLists, string>()
        : h.queries.lists;
    // The row of each target, by the id its element has in this tree, as a tree in a tab has the same targets.
    const triggers = new Map<string, Target>();
    return h.nav
      .ref(TreeRoot)
      .class(styles.tree)
      .attr("aria-label", "Sessions")
      .children(
        ...AsyncResult.match(lists, {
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
                  TreeMessage.OpenedMenu({ target: triggers.get(triggerId ?? "") ?? null }),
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
                        const id = h.id(target._tag, target.id);
                        triggers.set(id, target);
                        const row = h.div
                          .attr("id", id)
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
