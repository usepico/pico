import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Component from "effect/ui/Component";
import * as Renderer from "effect/ui/Renderer";
import * as Command from "effect/ui/Command";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { SessionId } from "@usepico/transcript/api";
import type { Workspace } from "@usepico/workspaces/api";
import type { Group } from "../../groups.ts";
import {
  CopyId,
  type Failure,
  IsRunning,
  SetArchived,
  SetPinned,
  SetWorkspaceArchived,
} from "./menu-commands.ts";
import {
  failure,
  maybeDone,
  type Notice,
  said,
  TreeRoot,
  type Undo,
  undoable,
  UndoButton,
} from "../notice.ts";
import { TreeMessage, type TreeModel } from "../tree-model.ts";

export const focusUndo = HtmlCommand.focus(UndoButton, () => Component.noop);

// An archive can answer long after it was asked. The notice takes the focus only where it would otherwise be
// lost, so that the user's typing elsewhere never lands on Undo, and an open menu stays open.
const FocusUndoIfFree = Command.make(
  "pico/workspaces-ui/FocusUndoIfFree",
  { args: { tree: Renderer.Ref } },
  ({ tree }) =>
    Renderer.Refs.use(
      (refs) => refs.lookup(tree) as Effect.Effect<Option.Option<globalThis.Element>>,
    ).pipe(
      Effect.map((root) => {
        if (Option.isNone(root)) return TreeMessage.CheckedFocus({ free: false });
        const active = root.value.ownerDocument.activeElement;
        return TreeMessage.CheckedFocus({
          free:
            active === null ||
            active === root.value.ownerDocument.body ||
            (root.value.contains(active) && active.closest('[role="menu"]') === null),
        });
      }),
    ),
);

export const focusUndoIfFree = FocusUndoIfFree.make({ tree: TreeRoot });

// The menu of the row, or of the workspace, whose archive just answered closes: its entries would act on
// what is gone.
export const menuAfter = (
  menu: (typeof TreeModel.Type)["menu"],
  undo: Undo,
): (typeof TreeModel.Type)["menu"] => {
  const { target } = menu;
  const ofArchived =
    target !== null &&
    (undo._tag === "Session"
      ? target._tag === "Session" && target.id === undo.session
      : undo._tag === "Workspace" && target._tag === "Workspace" && target.id === undo.workspace);
  return ofArchived ? { ...menu, open: false } : menu;
};

const noticed = (notice: Notice) => TreeMessage.Noticed({ notice });

export const archiveSession = (session: SessionId, title: string) =>
  SetArchived.make({ session, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${title}`, { _tag: "Session", session, label: title })),
      onFailure: ({ why, mayHaveRun }) =>
        noticed(
          mayHaveRun
            ? maybeDone(`pico did not answer, so ${title} may still have been archived.`, {
                _tag: "Session",
                session,
                label: title,
              })
            : failure(`Could not archive ${title}: ${why}`),
        ),
    }),
  );

export const archiveWorkspace = ({ id, name }: Workspace) =>
  SetWorkspaceArchived.make({ workspace: id, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${name}`, { _tag: "Workspace", workspace: id, label: name })),
      onFailure: ({ why, mayHaveRun }) =>
        noticed(
          mayHaveRun
            ? maybeDone(`pico did not answer, so ${name} may still have been archived.`, {
                _tag: "Workspace",
                workspace: id,
                label: name,
              })
            : failure(`Could not archive ${name}: ${why}`),
        ),
    }),
  );

export const copyId = (session: SessionId) =>
  CopyId.make({ session }).pipe(
    Command.match({
      onSuccess: () => noticed(said("Copied the session ID")),
      onFailure: (why) => noticed(failure(`Could not copy the session ID: ${why}`)),
    }),
  );

export const unarchive = (undo: Exclude<Undo, { _tag: "Draft" }>) => {
  const handlers = {
    onSuccess: () => Component.noop,
    onFailure: ({ why, mayHaveRun }: Failure) =>
      noticed(
        failure(
          mayHaveRun
            ? `pico did not answer, so ${undo.label} may be back already.`
            : `Could not undo archiving ${undo.label}: ${why}`,
          undo,
        ),
      ),
  };
  return undo._tag === "Session"
    ? SetArchived.make({ session: undo.session, archived: false }).pipe(Command.match(handlers))
    : SetWorkspaceArchived.make({ workspace: undo.workspace, archived: false }).pipe(
        Command.match(handlers),
      );
};

const titleOf = (groups: ReadonlyArray<Group>, session: SessionId) =>
  groups.flatMap((group) => group.sessions).find(({ id }) => id === session)?.title ??
  "the session";

// A pin takes no notice when it goes through: the row moving is the answer.
export const setPinned = (groups: ReadonlyArray<Group>, session: SessionId, pinned: boolean) => {
  const title = titleOf(groups, session);
  const verb = pinned ? "pin" : "unpin";
  return SetPinned.make({ session, pinned }).pipe(
    Command.match({
      onSuccess: () => Component.noop,
      onFailure: ({ why, mayHaveRun }) =>
        noticed(
          failure(
            mayHaveRun
              ? `pico did not answer, so ${title} may still have been ${verb}ned.`
              : `Could not ${verb} ${title}: ${why}`,
          ),
        ),
    }),
  );
};

// What a session's menu and the archive button in its row both ask: whether it, or a child, runs.
export const askToArchive = (groups: ReadonlyArray<Group>, session: SessionId) => {
  const title = titleOf(groups, session);
  return IsRunning.make({ session }).pipe(
    Command.match({
      onSuccess: (running) => TreeMessage.Checked({ session, title, running }),
      onFailure: (why) =>
        TreeMessage.Noticed({ notice: failure(`Could not archive ${title}: ${why}`) }),
    }),
  );
};
