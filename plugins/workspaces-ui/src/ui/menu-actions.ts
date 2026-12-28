import * as Component from "effect/ui/Component";
import * as Command from "effect/ui/Command";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { SessionId } from "@usepico/transcript/api";
import type { Workspace } from "@usepico/workspaces/api";
import { CopyId, SetArchived, SetWorkspaceArchived } from "./menu-commands.ts";
import { failure, type Notice, said, undoable, UndoButton } from "./notice.ts";
import { TreeMessage } from "./tree-message.ts";

export const focusUndo = HtmlCommand.focus(UndoButton, () => Component.noop);

export const noticed = (notice: Notice) => TreeMessage.Noticed({ notice });

export const archiveSession = (session: SessionId, title: string) =>
  SetArchived.make({ session, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${title}`, { _tag: "Session", session, label: title })),
      onFailure: (why) => noticed(failure(`Could not archive ${title}: ${why}`)),
    }),
  );

export const archiveWorkspace = ({ id, name }: Workspace) =>
  SetWorkspaceArchived.make({ workspace: id, archived: true }).pipe(
    Command.match({
      onSuccess: () =>
        noticed(undoable(`Archived ${name}`, { _tag: "Workspace", workspace: id, label: name })),
      onFailure: (why) => noticed(failure(`Could not archive ${name}: ${why}`)),
    }),
  );

export const copyId = (session: SessionId) =>
  CopyId.make({ session }).pipe(
    Command.match({
      onSuccess: () => noticed(said("Copied the session ID")),
      onFailure: (why) => noticed(failure(`Could not copy the session ID: ${why}`)),
    }),
  );
