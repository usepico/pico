import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { absoluteProject } from "./project.ts";

export { isWindowsPath } from "./project.ts";

export const WorkspaceId = Schema.String.check(
  Schema.isPattern(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u, {
    expected: "a ULID, 26 uppercase Crockford base32 characters starting with 0-7",
  }),
).pipe(Schema.brand("WorkspaceId"));
export type WorkspaceId = typeof WorkspaceId.Type;

export const Workspace = Schema.Struct({
  id: WorkspaceId,
  name: Schema.String,
  projects: Schema.Array(Schema.String),
  archived: Schema.Boolean,
});
export type Workspace = typeof Workspace.Type;

const Name = Schema.String.annotate({
  description: "Spaces at either end are dropped, and the rest must not be empty",
}).pipe(
  Schema.decodeTo(
    Schema.String.check(Schema.isNonEmpty({ expected: "a name that is not only spaces" })),
    SchemaTransformation.trim(),
  ),
);

// A browser, where a plugin's ./ui imports this API, has no process and so no platform to check against.
const Project = absoluteProject(typeof process === "undefined" ? undefined : process.platform);

const Projects = Schema.Array(Project)
  .annotate({
    description: "A path given twice is kept once, where it first appears",
  })
  .pipe(
    Schema.decodeTo(
      Schema.Array(Project),
      SchemaTransformation.transform({
        decode: (paths): ReadonlyArray<string> => [...new Set(paths)],
        encode: (paths) => paths,
      }),
    ),
  );

const Patched = Schema.TaggedStruct("Patched", {});
const SessionDeleted = Schema.TaggedStruct("SessionDeleted", {});
const Opened = Schema.TaggedStruct("Opened", { cwd: Schema.String });
const WorkspaceNotFound = Schema.TaggedStruct("WorkspaceNotFound", {});
const WorkspaceArchived = Schema.TaggedStruct("WorkspaceArchived", {});
const SessionInOtherWorkspace = Schema.TaggedStruct("SessionInOtherWorkspace", {
  workspace: WorkspaceId,
});

const Listed = Schema.Struct({
  archived: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true lists the archived workspaces instead of the others; defaults to false",
    }),
  ),
});

export const WorkspacesApi = Plugin.api("pico/workspaces", {
  actions: {
    create: Action.define({
      description:
        "Create a workspace: a name and the project folders its sessions work on, which need not exist yet.",
      input: Schema.Struct({ name: Name, projects: Projects }),
      output: Schema.Struct({ id: WorkspaceId }),
    }),
    list: Action.define({
      description: "List workspaces, oldest first.",
      input: Listed,
      output: Schema.Array(Workspace),
    }),
    watch: Action.define({
      description:
        "Stream the list that list answers for the same input. The first item is the current list; after each create or change of a workspace, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it.",
      stream: true,
      input: Listed,
      output: Schema.Array(Workspace),
    }),
    patch: Action.define({
      description:
        "Change a workspace; a field you leave out stays as it is. projects replaces the whole list, so to add a folder, pass the current list with it added. An archived workspace takes no new sessions; sessions already in it are unaffected.",
      input: Schema.Struct({
        id: Schema.String,
        name: Schema.optionalKey(Name),
        projects: Schema.optionalKey(Projects),
        archived: Schema.optionalKey(Schema.Boolean),
      }),
      output: Schema.Union([Patched, WorkspaceNotFound]),
    }),
    open: Action.define({
      description:
        "Put a session in a workspace and answer Opened with cwd, a directory that open creates for the session. The session's own cwd does not change: for the session to work there, create it with this directory as its cwd. A session stays in the workspace it first opened in: opening it there again answers the same cwd, also after the workspace was archived. Answers SessionInOtherWorkspace, with that workspace's id, when the session is in another workspace, and WorkspaceArchived when the session is in no workspace yet and this one is archived. With workspace null, open puts the session in no workspace and records nothing, so of keeps answering null for it: Opened carries a directory of the session's own, the same on every call. A session that is in a workspace gets SessionInOtherWorkspace instead, and no directory. Answers SessionDeleted, putting the session nowhere and creating no folder, when a session with this id was deleted: its id is never a session again, so call open with a new id.",
      input: Schema.Struct({ workspace: Schema.NullOr(WorkspaceId), session: SessionId }),
      output: Schema.Union([
        Opened,
        WorkspaceNotFound,
        WorkspaceArchived,
        SessionInOtherWorkspace,
        SessionDeleted,
      ]),
    }),
    sessions: Action.define({
      description:
        "Stream the ids of the sessions in a workspace, in the order they first opened there. The first item is the current list; after a session opens there or is deleted, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it. Fails, naming the id, when no workspace has this id.",
      stream: true,
      input: Schema.Struct({ workspace: WorkspaceId }),
      output: Schema.Array(SessionId),
    }),
    of: Action.define({
      description:
        "The workspace a session opened in, with its id, name, projects and whether it is archived; null when the session opened in none.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Workspace),
    }),
  },
});
