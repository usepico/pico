import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as ContextMenu from "effect/ui/kit/ContextMenu";
import { Layout } from "@usepico/ui/client";
import { Conversation } from "@usepico/conversation-ui/api";
import { SessionTree } from "../api.ts";
import { Current, Discard, Discarded, New, Restore } from "./commands.ts";
import { confirmArchive } from "./confirm-archive.ts";
import { EditWorkspace } from "./edit-workspace.ts";
import { entered, folded, withHeld } from "../hold.ts";
import { FoldsQuery, SetFold, toggled } from "./folds/folds.ts";
import {
  bringOf,
  draftsRead,
  draftsToOpen,
  groupsChanged,
  noFolds,
  noGroups,
  refolded,
  reheld,
  seenOf,
} from "./folds/seen.ts";
import { Now } from "./times/clock.ts";
import { DraftRows, Groups, Lists } from "./draft-rows.ts";
import {
  archiveSession,
  askToArchive,
  archiveWorkspace,
  copyId,
  focusUndo,
  focusUndoIfFree,
  setPinned,
  unarchive,
} from "./menu/menu-actions.ts";
import { icon } from "@usepico/ui/client";
import { groupList } from "./group-list.ts";
import { GroupingMenu } from "./grouping/grouping-menu.ts";
import { opener } from "./rows.ts";
import { noticeView, TreeRoot, undoable } from "./notice.ts";
import { initial, Target, TreeMessage, TreeModel } from "./tree-model.ts";
import { choiceOf, itemsOf } from "./menu/row-menu.ts";
import styles from "./tree.module.css";

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  model: TreeModel,
  message: TreeMessage,
  queries: {
    lists: { query: Lists, args: () => ({}) },
    current: {
      query: Current,
      args: () => ({}),
      onChange: () => TreeMessage.CurrentChanged(),
    },
    folds: { query: FoldsQuery, args: () => ({}) },
    draftRows: {
      query: DraftRows,
      args: () => ({}),
      onChange: draftsRead,
    },
    now: { query: Now, args: () => ({}) },
    groups: {
      query: Groups,
      args: () => ({}),
      onChange: groupsChanged,
    },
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
  init: () => initial,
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
    Began: ($, { session, where }) => $.run(Layout.open(Conversation, { session }, { where })),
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
      const groups = AsyncResult.getOrElse($.queries.groups, () => noGroups).groups;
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
      if (choice === "pin" || choice === "unpin")
        return $.evolve({ notice: null }).run(setPinned(groups, session, choice === "pin"));
      return $.evolve({ notice: null }).run(askToArchive(groups, session));
    },
    ClickedArchive: ($, { session }) => {
      const groups = AsyncResult.getOrElse($.queries.groups, () => noGroups).groups;
      return $.evolve({ notice: null }).run(askToArchive(groups, session));
    },
    ClickedUnpin: ($, { session }) => {
      const groups = AsyncResult.getOrElse($.queries.groups, () => noGroups).groups;
      return $.evolve({ notice: null }).run(setPinned(groups, session, false));
    },
    GroupsChanged: ($, { groups, drafts }) => {
      const { held, draftsSeen } = $.model;
      const { collapsed } = AsyncResult.getOrElse($.queries.folds, () => noFolds);
      const open = draftsToOpen(draftsSeen, drafts, collapsed);
      const fresh = [
        ...new Set(drafts.map(({ session }) => session).filter((id) => !draftsSeen?.includes(id))),
      ];
      const next = {
        held: held && folded(held, groups, bringOf($.queries.current)),
        draftsSeen: draftsSeen === null ? null : [...draftsSeen, ...fresh],
      };
      if (open.length > 0)
        return $.evolve(next).run(
          SetFold.make({ kind: "collapsed", groups: open, on: false }).pipe(Command.asNoop),
        );
      return held === null && fresh.length === 0 ? $.model : $.evolve(next);
    },
    // The drafts of the start are those of the first read, which comes after the first groups.
    DraftsRead: ($, { drafts }) =>
      $.model.draftsSeen === null ? $.evolve({ draftsSeen: drafts }) : $.model,
    CurrentChanged: ($) => $.evolve({ held: refolded($.model.held, $.queries) }),
    Hovered: ($, { over }) => {
      if (!over) return $.evolve({ held: null });
      if ($.model.held !== null) return $.model;
      const value = AsyncResult.getOrElse($.queries.groups, () => noGroups);
      const { more } = AsyncResult.getOrElse($.queries.folds, () => noFolds);
      return $.evolve({
        held: entered(value, new Set(more), seenOf($.queries.current, $.model.focus)),
      });
    },
    ClickedHeading: ($, { group }) =>
      $.evolve({ held: reheld($.model.held, $.queries, group, $.model.focus) }).run(
        toggled("collapsed", group),
      ),
    ClickedMore: ($, { group }) =>
      $.evolve({ held: reheld($.model.held, $.queries, group, $.model.focus) }).run(
        toggled("more", group),
      ),
    Focused: ($, { focus }) => $.evolve({ focus }),
    Asking: ($, { asking }) => $.evolve({ asking }),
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
  view: (h, { notice, restored, menu, editing, confirming, held, focus, asking }) => {
    const folds = AsyncResult.getOrElse(h.queries.folds, () => noFolds);
    const collapsed = new Set(folds.collapsed);
    const expanded = new Set(folds.more);
    const seen = seenOf(h.queries.current, focus);
    const groups = AsyncResult.value(h.queries.groups);
    const value = Option.getOrElse(groups, () => noGroups);
    const draftOf = new Map(value.drafts.map((node) => [node.id, node] as const));
    const pins = new Set(value.pins);
    const menuPinned = menu.target?._tag === "Session" && pins.has(menu.target.id);
    // The groups wait until pico/loop has told the archived sessions apart from the others.
    const lists =
      AsyncResult.isSuccess(h.queries.lists) && Option.isNone(groups)
        ? AsyncResult.initial<unknown, string>()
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
          onSuccess: () => [
            h.header
              .key("top")
              .class(styles.top)
              .children(
                opener(h, TreeMessage.ClickedNew)
                  .key("new")
                  .class(styles.new)
                  .children(icon(h, "square-pen", styles.icon), "New session"),
                GroupingMenu(h, { key: "grouping", props: {} }),
              ),
            ContextMenu.ContextMenu(h, {
              key: "menu",
              props: { open: menu.open, items: itemsOf(menu.target, menuPinned) },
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
                groupList(h, parts, {
                  shown: withHeld(value, held, bringOf(h.queries.current)),
                  grouping: value.grouping,
                  collapsed,
                  expanded,
                  seen,
                  drafts: draftOf,
                  now: AsyncResult.getOrElse(h.queries.now, () => null),
                  restored,
                  asking,
                  menuTarget: menu.target,
                  triggers,
                  pins,
                }),
            }),
          ],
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
