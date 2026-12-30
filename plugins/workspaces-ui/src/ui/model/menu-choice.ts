import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";

export const Target = Schema.Union([
  Schema.TaggedStruct("Session", { id: SessionId }),
  Schema.TaggedStruct("Draft", { id: SessionId }),
  Schema.TaggedStruct("Workspace", { id: WorkspaceId }),
]);
export type Target = typeof Target.Type;

export const Choice = Schema.Literals(["open", "copy", "archive", "rename", "folder"]);
export type Choice = typeof Choice.Type;
