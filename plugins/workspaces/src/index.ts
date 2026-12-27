import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { Actions, ActionFailed, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { type ToolDefinition, type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { WorkspaceId, WorkspacesApi } from "./api.ts";
import { groupDescription, workspacePart } from "./model-text.ts";
import { openStore } from "./store.ts";

const Settings = Schema.Struct({ tools: Schema.optionalKey(Schema.Boolean) });

const tool = (name: string, action: "create" | "list" | "patch"): ToolDefinition => ({
  tool: name,
  action: WorkspacesApi.actions[action].name,
  ...(action === "list" ? { resume: WorkspacesApi.actions.list.name } : {}),
  mode: "deferred",
});

const made = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeDirectory(dir, { recursive: true })).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

const workspacesGroup: ToolGroup = {
  group: "workspaces",
  description: groupDescription,
  tools: [
    tool("workspace_create", "create"),
    tool("workspace_list", "list"),
    tool("workspace_patch", "patch"),
  ],
};

export const workspaces = Plugin.define(WorkspacesApi, {
  settings: Settings,
  requires: [TranscriptApi],
  setup: (settings) =>
    Effect.gen(function* () {
      const data = yield* Paths.data;
      const store = yield* openStore(data);
      // The sessions whose delete passed this plugin's hook: pico/transcript marks one only after every
      // plugin's hook ran, and an open in between would join a session that is about to be gone.
      const deleting = new Set<string>();
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.map(store.of(request.session), (workspace) =>
            workspace === undefined
              ? request
              : {
                  ...request,
                  system: [...request.system, { priority: 150, text: workspacePart(workspace) }],
                },
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        SessionsApi.hooks.spawned,
        (spawned) =>
          Effect.as(
            Effect.flatMap(store.of(spawned.parent), (workspace) =>
              workspace === undefined
                ? Effect.void
                : store.join(spawned.child, workspace.id, Effect.void),
            ),
            spawned,
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.as(
            Effect.andThen(
              Effect.sync(() => deleting.add(deleted.session)),
              store.leave(deleted.session),
            ),
            deleted,
          ),
        { stage: "extend" },
      );
      if (settings.tools === true)
        yield* Hooks.on(
          ToolsApi.hooks.register,
          (groups) => Effect.succeed([...groups, workspacesGroup]),
          { stage: "extend" },
        );
      return {
        create: {
          run: ({ name, projects }) =>
            Effect.gen(function* () {
              const id = WorkspaceId.make(yield* newUlid);
              yield* store.insert({ id, name, projects, archived: false });
              return { id };
            }),
        },
        list: { run: ({ archived = false }) => store.list(archived) },
        watch: { run: ({ archived = false }) => store.watched(store.list(archived)) },
        patch: {
          run: ({ id, ...change }) =>
            Effect.map(store.patch(id, change), (found) =>
              found ? ({ _tag: "Patched" } as const) : ({ _tag: "WorkspaceNotFound" } as const),
            ),
        },
        open: {
          run: ({ workspace, session }) =>
            Effect.gen(function* () {
              if ((yield* store.find(workspace)) === undefined)
                return { _tag: "WorkspaceNotFound" } as const;
              if (yield* Actions.call(TranscriptApi.actions["was-deleted"], { session }))
                return { _tag: "SessionDeleted" } as const;
              const cwd = `${data}/${workspace}/${session}`;
              const recorded = yield* store.join(session, workspace, made(cwd));
              if (recorded === undefined) return { _tag: "WorkspaceArchived" } as const;
              if (deleting.has(session)) {
                yield* store.leave(session);
                return { _tag: "SessionDeleted" } as const;
              }
              if (recorded !== workspace)
                return { _tag: "SessionInOtherWorkspace", workspace: recorded } as const;
              return { _tag: "Opened", cwd } as const;
            }),
        },
        sessions: {
          run: ({ workspace }) =>
            Effect.gen(function* () {
              if ((yield* store.find(workspace)) === undefined)
                return yield* ActionFailed.failed(`no workspace has the id ${workspace}`);
              return yield* store.watched(store.sessionsIn(workspace));
            }),
        },
        of: {
          run: ({ session }) => Effect.map(store.of(session), (workspace) => workspace ?? null),
        },
      };
    }),
});

export default workspaces;
