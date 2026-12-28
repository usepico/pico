import * as Component from "effect/ui/Component";
import * as Command from "effect/ui/Command";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { SessionId } from "@usepico/transcript/api";
import type { Workspace } from "@usepico/workspaces/api";
import { CopyId, type Failure, SetArchived, SetWorkspaceArchived } from "./menu-commands.ts";
import {
  failure,
  maybeDone,
  type Notice,
  said,
  type Undo,
  undoable,
  UndoButton,
} from "./notice.ts";
import { TreeMessage } from "./rows.ts";

export const focusUndo = HtmlCommand.focus(UndoButton, () => Component.noop);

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
