import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { WorkspacesApi } from "@usepico/workspaces/api";
import {
  answer,
  asUi,
  found,
  R1,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
} from "../test/sessions.ts";

describe("a child of a session in a workspace", () => {
  it.effect(
    "is in the parent's workspace from its first request, after the sub-agent part, without a directory of its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { id } = yield* found(WorkspacesApi.actions.create, {
              name: "pico",
              projects: ["/x"],
            });
            const opened = yield* found(WorkspacesApi.actions.open, { workspace: id, session: R1 });
            if (opened._tag !== "Opened") return yield* Effect.die(opened._tag);
            yield* started(R1, opened.cwd);
            const { child } = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: opened.cwd });
            if (child === undefined) return yield* Effect.die("no child");
            yield* answer(models, R1, text("等着"));
            const first = yield* models.next(child);
            const fs = yield* FileSystem.FileSystem;
            return {
              id,
              system: first.input.system,
              of: yield* found(WorkspacesApi.actions.of, { session: child }),
              dirs: yield* Effect.orDie(fs.readDirectory(`${dir}/workspaces/${id}`)),
            };
          }).pipe(Effect.provide(BunFileSystem.layer)),
          { base: true, workspaces: true },
        );
        expect(seen.system).toStrictEqual([
          expect.stringContaining("# Environment\nWorking directory: "),
          expect.stringMatching(/^# Sub-agent\n/u),
          `Workspace: pico (${seen.id})\nProjects: /x`,
        ]);
        expect(seen.of).toStrictEqual({
          id: seen.id,
          name: "pico",
          projects: ["/x"],
          archived: false,
        });
        expect(seen.dirs).toStrictEqual([R1]);
      }).pipe(Effect.scoped),
  );
});
