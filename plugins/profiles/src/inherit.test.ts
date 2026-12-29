import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { called, said } from "@usepico/pi-providers/testing";
import { sessions } from "@usepico/sessions";
import { type Profile } from "@usepico/profiles/api";
import { SessionsApi } from "@usepico/sessions/api";
import { fable } from "@usepico/models/testing";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  assign,
  NotesApi,
  notesPlugin,
  profileOf,
  S1,
  S2,
  S3,
  shellPlugin,
  tempDir,
  toolResults,
  withKernel,
} from "../test/profiles.ts";

const defined: ReadonlyArray<Profile> = [
  { name: "reader", allow: ["acme/notes/read"] },
  { name: "writer", allow: ["acme/notes/*"] },
  { name: "full" },
  { name: "quiet", off: [NotesApi.name] },
  { name: "no-read", deny: ["acme/notes/read"] },
  { name: "no-write", deny: ["acme/notes/write"] },
  { name: "no-shell", deny: ["acme/shell/*"] },
];
const kit = [notesPlugin, jobs, sessions];

const gate = () => {
  let open = false;
  const definition = Plugin.define(Plugin.api("acme/gate", {}), {
    requires: [SessionsApi],
    setup: () =>
      Hooks.on(
        SessionsApi.hooks.spawned,
        (spawned) => (open ? Effect.succeed(spawned) : ActionFailed.failed("closed")),
        { stage: "final" },
      ),
  });
  return { definition, open: () => (open = true) };
};

const spawn = (parent: typeof S1, id?: typeof S1) =>
  Actions.call(SessionsApi.actions.spawn, {
    prompt: "Say ok",
    cwd: "/tmp",
    session: parent,
    ...(id === undefined ? {} : { id }),
  });

const makeParent = (session: typeof S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp", model: fable });

const sessionsListed = Effect.map(Actions.call(TranscriptApi.actions.list, {}), (all) =>
  all.map(({ id }) => id),
);

const allToolsOf = (session: typeof S1) =>
  Effect.map(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "tools" in rendered ? rendered.tools.map(({ name }) => name).toSorted() : ["no session"],
  );

const toolsOf = (session: typeof S1) =>
  Effect.map(allToolsOf(session), (names) =>
    names.filter((name) => name.startsWith("notes_") || name.startsWith("shell_")),
  );

const childOf = (parent: typeof S1, id?: typeof S1) =>
  Effect.flatMap(spawn(parent, id), (spawned) =>
    spawned._tag === "Spawned" ? Effect.succeed(spawned.session) : Effect.die("no child"),
  );

describe("a child session started through pico/sessions", () => {
  it.effect(
    "gets its parent's profile when it has none, and gets none from a parent without one, and its model sees only the tools the profile allows",
    () =>
      Effect.gen(function* () {
        const { result, requests } = yield* withKernel(
          yield* tempDir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* makeParent(S2);
            const inherited = yield* childOf(S1);
            const plain = yield* childOf(S2);
            return {
              inherited: yield* profileOf(inherited),
              plain: yield* profileOf(plain),
              id: inherited,
            };
          }),
        );
        expect(result.inherited).toBe("reader");
        expect(result.plain).toBeNull();
        const childRequest = requests.find(({ session }) => session === result.id);
        expect(childRequest?.tools.map(({ name }) => name)).toStrictEqual(["notes_read"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is limited by its parent's profile when it is assigned a looser one, and so is every session it starts, also after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* assign(S2, "full");
            const child = yield* childOf(S1, S2);
            yield* assign(S3, "full");
            const grandchild = yield* childOf(child, S3);
            return {
              child: yield* toolsOf(child),
              grandchild: yield* toolsOf(grandchild),
              parent: yield* toolsOf(S1),
              own: yield* profileOf(child),
            };
          }),
        );
        expect(first.result).toStrictEqual({
          child: ["notes_read"],
          grandchild: ["notes_read"],
          parent: ["notes_read"],
          own: "full",
        });
        const again = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.all({ child: toolsOf(S2), grandchild: toolsOf(S3), own: profileOf(S2) }),
        );
        expect(again.result).toStrictEqual({
          child: ["notes_read"],
          grandchild: ["notes_read"],
          own: "full",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers its own profile, else the nearest one it is limited by, and a later assign to the parent changes neither the limit nor the answer",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const read = Effect.all({
          grandchild: profileOf(S3),
          grandchildTools: toolsOf(S3),
          child: profileOf(S2),
          childTools: toolsOf(S2),
        });
        const first = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* childOf(S1, S2);
            yield* childOf(S2, S3);
            yield* assign(S1, "full");
            yield* assign(S2, "writer");
            return yield* read;
          }),
        );
        const expected = {
          grandchild: "reader",
          grandchildTools: ["notes_read"],
          child: "writer",
          childTools: ["notes_read"],
        };
        expect(first.result).toStrictEqual(expected);
        const again = yield* withKernel(dir, [], defined, kit, read);
        expect(again.result).toStrictEqual(expected);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is limited by every profile above it, each to the tools it allows: the grandparent, the child and the grandchild each leave out another tool",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          defined,
          [...kit, shellPlugin().definition],
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "no-read");
            yield* assign(S2, "no-write");
            yield* assign(S3, "no-shell");
            const child = yield* childOf(S1, S2);
            const grandchild = yield* childOf(child, S3);
            return {
              parent: yield* toolsOf(S1),
              child: yield* toolsOf(child),
              grandchild: yield* toolsOf(grandchild),
            };
          }),
        );
        expect(result).toStrictEqual({
          parent: ["notes_write", "shell_run"],
          child: ["shell_run"],
          grandchild: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off the plugins its parent's profile turns off and leaves out the tools its own profile denies, also after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const kitWithShell = [...kit, shellPlugin().definition];
        const read = (child: typeof S1) =>
          Effect.all({
            tools: allToolsOf(child),
            on: Actions.call(LoopApi.actions["plugins-on"], { session: child }),
          });
        const first = yield* withKernel(
          dir,
          [],
          defined,
          kitWithShell,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "quiet");
            yield* assign(S2, "no-shell");
            return yield* read(yield* childOf(S1, S2));
          }),
        );
        const again = yield* withKernel(dir, [], defined, kitWithShell, read(S2));
        for (const { tools, on } of [first.result, again.result]) {
          expect(tools).not.toContain("shell_run");
          expect(tools.filter((name) => name.startsWith("notes_"))).toStrictEqual([]);
          expect(tools).toContain("jobs");
          expect(on).not.toContain("acme/notes");
          expect(on).toContain("acme/shell");
          expect(on).toContain("pico/sessions");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "runs no action when its model calls a tool only the profile above it denies, though its own profile allows it",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { result } = yield* withKernel(
          yield* tempDir,
          [[called("call_1", "shell_run", {})], [said("不行")]],
          defined,
          [...kit, shell.definition],
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "no-shell");
            yield* assign(S2, "full");
            const child = yield* childOf(S1, S2);
            return yield* until(child, runEnds(1));
          }),
        );
        expect(shell.ran()).toBe(0);
        expect(toolResults(result)).toStrictEqual([
          expect.objectContaining({ call: "call_1", failed: true }),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sees no tools when a profile above it is not defined now, and its notice names that profile and not its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
          }),
        );
        const { result, requests } = yield* withKernel(
          dir,
          [],
          [{ name: "full" }],
          kit,
          Effect.gen(function* () {
            yield* assign(S2, "full");
            const child = yield* childOf(S1, S2);
            return { child: yield* profileOf(child), tools: yield* allToolsOf(child) };
          }),
        );
        expect(result).toStrictEqual({ child: "full", tools: [] });
        const notice = requests
          .find(({ session }) => session === S2)
          ?.system.map(({ text }) => text)
          .join("\n");
        expect(notice).toContain("reader");
        expect(notice).not.toContain("full is not defined");
      }).pipe(Effect.scoped),
  );

  it.effect("has no limit from a parent that has no profile", () =>
    Effect.gen(function* () {
      const { result } = yield* withKernel(
        yield* tempDir,
        [],
        defined,
        kit,
        Effect.gen(function* () {
          yield* makeParent(S1);
          yield* assign(S2, "full");
          const child = yield* childOf(S1, S2);
          return yield* toolsOf(child);
        }),
      );
      expect(result).toStrictEqual(["notes_read", "notes_write"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is never made when the profile store refuses the write: the caller is told, no session, no input and no model request exist, and it stays so after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            const database = new Database(`${dir}/profiles/profiles.db`);
            database.run(
              "CREATE TRIGGER full BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'disk full'); END",
            );
            database.close();
            const message = yield* spawn(S1, S3).pipe(
              Effect.as(""),
              Effect.catchTag("ActionFailed", (failed) => Effect.succeed(failed.message)),
            );
            return { message, sessions: yield* sessionsListed };
          }),
        );
        expect(first.result.message).toContain("pico/profiles");
        expect(first.result.sessions).toStrictEqual([S1]);
        expect(first.requests.filter(({ session }) => session === S3)).toStrictEqual([]);
        const again = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            return {
              sessions: yield* sessionsListed,
              parent: yield* Actions.call(SessionsApi.actions.parent, { session: S3 }),
              profile: yield* profileOf(S3),
            };
          }),
        );
        expect(again.result).toStrictEqual({ sessions: [S1], parent: null, profile: null });
        expect(again.requests.filter(({ session }) => session === S3)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("loses the limits it was under when it is deleted, also after a restart", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const first = yield* withKernel(
        dir,
        [],
        defined,
        kit,
        Effect.gen(function* () {
          yield* makeParent(S1);
          yield* assign(S1, "reader");
          const child = yield* childOf(S1, S2);
          const before = yield* profileOf(child);
          yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: child });
          return { before, after: yield* profileOf(child) };
        }),
      );
      expect(first.result).toStrictEqual({ before: "reader", after: null });
      const again = yield* withKernel(dir, [], defined, kit, profileOf(S2));
      expect(again.result).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces the limits a refused spawn of the same id left with its new parent's, and keeps the profile assigned to it",
    () =>
      Effect.gen(function* () {
        const gated = gate();
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          defined,
          [...kit, gated.definition],
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* makeParent(S2);
            yield* assign(S2, "no-read");
            yield* assign(S3, "full");
            yield* Effect.ignore(spawn(S1, S3));
            gated.open();
            yield* spawn(S2, S3);
            return { tools: yield* toolsOf(S3), own: yield* profileOf(S3) };
          }),
        );
        expect(result).toStrictEqual({ tools: ["notes_write"], own: "full" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the limits a refused spawn of the same id left when its new parent has none",
    () =>
      Effect.gen(function* () {
        const gated = gate();
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          defined,
          [...kit, gated.definition],
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* makeParent(S2);
            yield* Effect.ignore(spawn(S1, S3));
            const left = yield* profileOf(S3);
            gated.open();
            yield* spawn(S2, S3);
            return { left, now: yield* profileOf(S3), tools: yield* toolsOf(S3) };
          }),
        );
        expect(result).toStrictEqual({
          left: "reader",
          now: null,
          tools: ["notes_read", "notes_write"],
        });
      }).pipe(Effect.scoped),
  );
});
