import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import * as ContextMenu from "effect/ui/kit/ContextMenu";
import { SessionId } from "@usepico/transcript/api";
import type { Group } from "../groups.ts";
import { Layout } from "@usepico/ui/client";
import { Conversation } from "@usepico/conversation-ui/api";
import { Workspace } from "@usepico/workspaces/api";
import { SessionTree } from "../api.ts";
import { Current, Discard, Discarded, New, Restore } from "./commands.ts";
import { confirmArchive } from "./confirm-archive.ts";
import { EditWorkspace } from "./edit-workspace.ts";
import { folded, Held, heldOf, withHeld } from "../hold.ts";
import { Now } from "./times/clock.ts";
import { Groups, Lists } from "./draft-rows.ts";
import {
  archiveSession,
  archiveWorkspace,
  copyId,
  focusUndo,
  focusUndoIfFree,
  unarchive,
} from "./menu-actions.ts";
import { IsRunning } from "./menu-commands.ts";
import { icon } from "@usepico/ui/client";
import { RowEvents } from "./row-events.ts";
import { groupSection, opener, TreeMessage } from "./rows.ts";
import { failure, Notice, noticeView, TreeRoot, undoable } from "./notice.ts";
import { choiceOf, itemsOf, menuOf, Target } from "./row-menu.ts";
import styles from "./tree.module.css";

// What a session's menu and the archive button in its row both ask: whether it, or a child, runs.
const askToArchive = (groups: ReadonlyArray<Group>, session: SessionId) => {
  const title =
    groups.flatMap((group) => group.sessions).find(({ id }) => id === session)?.title ??
    "the session";
  return IsRunning.make({ session }).pipe(
    Command.match({
      onSuccess: (running) => TreeMessage.Checked({ session, title, running }),
      onFailure: (why) =>
        TreeMessage.Noticed({ notice: failure(`Could not archive ${title}: ${why}`) }),
    }),
  );
};

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  // restored is the draft an Undo here brought back, until its row took the focus. The menu keeps its target while
  // it closes, as its entries stay drawn until then. confirming is the running session whose archiving waits
  // for the user.
  model: Schema.Struct({
    notice: Schema.NullOr(Notice),
    restored: Schema.NullOr(SessionId),
    menu: Schema.Struct({ open: Schema.Boolean, target: Schema.NullOr(Target) }),
    editing: Schema.NullOr(
      Schema.Struct({ workspace: Workspace, mode: Schema.Literals(["name", "folders"]) }),
    ),
    confirming: Schema.NullOr(Schema.Struct({ session: SessionId, title: Schema.String })),
    held: Schema.NullOr(Held),
  }),
  message: TreeMessage,
  queries: {
    lists: { query: Lists, args: () => ({}) },
    current: { query: Current, args: () => ({}) },
    now: { query: Now, args: () => ({}) },
    groups: {
      query: Groups,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: ({ groups }) => TreeMessage.GroupsChanged({ groups: heldOf(groups) }),
        }),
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
  init: () => ({
    notice: null,
    restored: null,
    menu: { open: false, target: null },
    editing: null,
    confirming: null,
    held: null,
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
      const groups = AsyncResult.getOrElse($.queries.groups, () => ({ groups: [] })).groups;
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
      return $.evolve({ notice: null }).run(askToArchive(groups, session));
    },
    ClickedArchive: ($, { session }) => {
      const groups = AsyncResult.getOrElse($.queries.groups, () => ({ groups: [] })).groups;
      return $.evolve({ notice: null }).run(askToArchive(groups, session));
    },
    GroupsChanged: ($, { groups }) => $.evolve({ held: folded($.model.held, groups) }),
    Hovered: ($, { over }) =>
      over
        ? $.model.held === null
          ? $.evolve({
              held: heldOf(AsyncResult.getOrElse($.queries.groups, () => ({ groups: [] })).groups),
            })
          : $.model
        : $.evolve({ held: null }),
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
  view: (h, { notice, restored, menu, editing, confirming, held }) => {
    const current = AsyncResult.getOrElse(h.queries.current, () => null);
    const groups = AsyncResult.value(h.queries.groups);
    const draftOf = new Map(
      Option.getOrElse(groups, () => ({ drafts: [] })).drafts.map(
        (node) => [node.id, node] as const,
      ),
    );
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
            opener(h, TreeMessage.ClickedNew)
              .key("new")
              .class(styles.new)
              .children(icon(h, "square-pen", styles.icon), "New session"),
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
              view: (parts) => {
                const shown = withHeld(
                  Option.getOrElse(groups, () => ({ groups: [] })).groups,
                  held,
                );
                const now = AsyncResult.getOrElse(h.queries.now, () => null);
                return h.div
                  .class(styles.groups)
                  .onMount(
                    RowEvents({}).pipe(
                      Mount.map((event) =>
                        event._tag === "Open"
                          ? TreeMessage.ClickedSession({ session: event.session, where: "beside" })
                          : event._tag === "Archive"
                            ? TreeMessage.ClickedArchive({ session: event.session })
                            : TreeMessage.Hovered({ over: event.over }),
                      ),
                    ),
                  )
                  .children(
                    shown.length === 0 && h.p.class(styles.note).children("No sessions yet"),
                    ...shown.map((group) =>
                      groupSection(
                        h,
                        (target, opens) => {
                          // A row has its button to take the focus, and only a heading needs one of its own.
                          const id = h.id(target._tag, target.id);
                          triggers.set(id, target);
                          const row = h.div
                            .class(styles.row)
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
                        draftOf,
                        now,
                      ),
                    ),
                    menuOf(h, parts, menu.target),
                  );
              },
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
