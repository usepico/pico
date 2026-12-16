import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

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
  description:
    "The workspace's name, such as pico; spaces at either end are dropped, and the rest must not be empty",
}).pipe(
  Schema.decodeTo(
    Schema.String.check(Schema.isNonEmpty({ expected: "a name that is not only spaces" })),
    SchemaTransformation.trim(),
  ),
);

const windows = process.platform === "win32";

const Project = Schema.String.check(
  windows
    ? Schema.isPattern(/^(?:[A-Za-z]:[\\/]|\\\\)/u, {
        expected: "an absolute path, such as C:\\Users\\me\\app",
      })
    : Schema.isPattern(/^\//u, { expected: "an absolute path, such as /Users/me/app" }),
);

const Projects = Schema.Array(Project)
  .annotate({
    description:
      "The absolute paths of the project folders the workspace's sessions work on; a path given twice is kept once, where it first appears",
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

const Id = WorkspaceId.annotate({ description: "The workspace's id" });
const Session = SessionId.annotate({ description: "The session's id" });

const Patched = Schema.TaggedStruct("Patched", {});
const Opened = Schema.TaggedStruct("Opened", { cwd: Schema.String });
const WorkspaceNotFound = Schema.TaggedStruct("WorkspaceNotFound", {});
const WorkspaceArchived = Schema.TaggedStruct("WorkspaceArchived", {});
const SessionInOtherWorkspace = Schema.TaggedStruct("SessionInOtherWorkspace", {
  workspace: WorkspaceId,
});

export const WorkspacesApi = Plugin.api("pico/workspaces", {
  actions: {
    create: Action.command({
      description:
        "Create a workspace: a name and the project folders its sessions work on. Answers the new workspace's id, a ULID. projects may be empty, and the folders need not exist yet.",
      input: Schema.Struct({ name: Name, projects: Projects }),
      output: Schema.Struct({ id: WorkspaceId }),
    }),
    list: Action.query({
      description:
        "List workspaces, oldest first, each with its id, name, projects and whether it is archived. Lists only the workspaces whose archived equals the archived you pass, which defaults to false: without archived, or with false, the workspaces that are not archived; with true, the archived ones.",
      input: Schema.Struct({
        archived: Schema.optionalKey(
          Schema.Boolean.annotate({
            description: "true lists the archived workspaces instead; defaults to false",
          }),
        ),
      }),
      output: Schema.Array(Workspace),
    }),
    patch: Action.command({
      description:
        "Change a workspace; a field you leave out stays as it is. projects is the whole new list and replaces the old one, so to add a folder, pass the current list with the folder added. archived: true archives the workspace and false unarchives it. An archived workspace is left out of list unless asked for and takes no new sessions; sessions already in it are unaffected. Answers Patched, or WorkspaceNotFound when no workspace has this id.",
      input: Schema.Struct({
        id: Id,
        name: Schema.optionalKey(Name),
        projects: Schema.optionalKey(Projects),
        archived: Schema.optionalKey(
          Schema.Boolean.annotate({
            description: "true archives the workspace, false unarchives it",
          }),
        ),
      }),
      output: Schema.Union([Patched, WorkspaceNotFound]),
    }),
    open: Action.command({
      description:
        "Put a session in a workspace and answer Opened with the session's working directory, <pico/workspaces data dir>/<workspace id>/<session id>, which open creates. A session stays in the workspace it first opened in: opening it there again answers the same cwd, also after the workspace was archived. Answers WorkspaceNotFound when no workspace has this id; then SessionInOtherWorkspace, with that workspace's id, when the session is in another workspace; then WorkspaceArchived when the session is in no workspace yet and this one is archived.",
      input: Schema.Struct({ workspace: Id, session: Session }),
      output: Schema.Union([Opened, WorkspaceNotFound, WorkspaceArchived, SessionInOtherWorkspace]),
    }),
    of: Action.query({
      description:
        "The workspace a session opened in, with its id, name, projects and whether it is archived; null when the session opened in none.",
      input: Schema.Struct({ session: Session }),
      output: Schema.NullOr(Workspace),
    }),
  },
});
