import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  archive,
  asUi,
  create,
  gatedLoop,
  I2,
  inputsFrom,
  makeGate,
  R1,
  readAll,
  scriptedModels,
  sendDirectly,
  settle,
  spawnDirectly,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const spawned = (parent: SessionId, cwd: string, prompt = "Say ok") =>
  Effect.flatMap(spawnDirectly({ prompt, cwd, session: parent }), (answer) =>
    answer._tag === "Spawned" ? Effect.succeed(answer.session) : Effect.die("no child"),
  );

const lastArchive = (entries: ReadonlyArray<Entry>) => {
  const mark = entries.findLast(({ kind }) => kind === "archive");
  return mark === undefined ? undefined : Schema.decodeUnknownSync(Archive)(mark.data);
};

const reported = (count: number) => (entries: ReadonlyArray<Entry>) =>
  inputsFrom(entries, "pico/jobs").length === count;

describe("archiving a parent with a tree of sessions under it", () => {
  it.effect(
    "archives every descendant of a tree deeper than the kernel's limit of nested calls, and deleting the parent deletes them all",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const tree: Array<SessionId> = [];
            let parent = R1;
            for (let depth = 0; depth < 20; depth += 1) {
              parent = yield* spawned(parent, dir);
              tree.push(parent);
            }
            const archived = yield* archive(R1);
            const states = yield* Effect.forEach(tree, (child) =>
              Effect.map(readAll(child), (entries) => lastArchive(entries)?.archived),
            );
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: R1 });
            const left = yield* Effect.forEach([R1, ...tree], (session) =>
              Actions.call(TranscriptApi.actions.session, { session }),
            );
            return { archived: archived._tag, states, deleted, left };
          }),
        );
        expect(seen).toStrictEqual({
          archived: "Archived",
          states: Array.from({ length: 20 }, () => true),
          deleted: { _tag: "Deleted" },
          left: Array.from({ length: 21 }, () => null),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a grandchild the user unarchived after the parent's archive, though the cascade reached the child between them later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const cascade = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* answer(models, child, text("ok"));
            yield* until(R1, reported(1));
            const grandchild = yield* spawned(child, dir);
            yield* answer(models, grandchild, text("ok"));
            yield* until(child, reported(1));
            yield* archive(grandchild);
            const archiving = yield* Effect.forkScoped(archive(R1));
            yield* Deferred.await(cascade.reached);
            yield* archive(grandchild, false);
            yield* Deferred.succeed(cascade.release, undefined);
            yield* Fiber.join(archiving);
            yield* settle;
            return {
              child: lastArchive(yield* readAll(child)),
              grandchild: lastArchive(yield* readAll(grandchild)),
            };
          }),
          { loop: gatedLoop("pico/sessions", { archive: cascade }) },
        );
        expect(seen.child).toMatchObject({ archived: true });
        expect(seen.grandchild).toStrictEqual({ archived: false });
      }).pipe(Effect.scoped),
  );
});

describe("archiving a parent whose child was archived before", () => {
  it.effect(
    "archives a grandchild that a send unarchived after the child's archive, and leaves the child as it was",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* answer(models, child, text("ok"));
            yield* until(R1, reported(1));
            const grandchild = yield* spawned(child, dir);
            yield* answer(models, grandchild, text("ok"));
            yield* until(child, reported(1));
            yield* archive(child);
            const archives = (entries: ReadonlyArray<Entry>) =>
              entries.filter(({ kind }) => kind === "archive").length;
            const childArchives = archives(yield* readAll(child));
            yield* Actions.call(LoopApi.actions.send, {
              session: grandchild,
              id: I2,
              text: "keep going",
            });
            yield* models.next(grandchild);
            yield* archive(R1);
            yield* settle;
            const grandchildEntries = yield* readAll(grandchild);
            return {
              childArchives: archives(yield* readAll(child)) - childArchives,
              grandchild: grandchildEntries.slice(-2).map(({ kind }) => kind),
              archived: lastArchive(grandchildEntries)?.archived,
            };
          }),
        );
        expect(seen).toStrictEqual({
          childArchives: 0,
          grandchild: ["run-end", "archive"],
          archived: true,
        });
      }).pipe(Effect.scoped),
  );
});

describe("a restart after a parent's archive entry, before its archived hook ran", () => {
  it.effect("archives the parent's child before the child's open run asks its model again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const child = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const child = yield* spawned(R1, dir);
          yield* Actions.call(TranscriptApi.actions.write, {
            session: R1,
            entries: [{ kind: "archive", data: { archived: true } }],
          });
          return child;
        }),
      );
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const entries = yield* until(child, (all) => lastArchive(all) !== undefined);
          yield* settle;
          return entries.slice(-2).map(({ kind, data }) => ({ kind, data }));
        }),
      );
      expect(seen).toMatchObject([
        { kind: "run-end", data: { _tag: "Interrupted" } },
        { kind: "archive", data: { archived: true } },
      ]);
      expect(models.seen.filter(({ cacheKey }) => cacheKey === child)).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

// acme/slow holds each archive of a session the test names in its archived hook until the test
// releases it.
const slowArchive = (
  gate: { readonly reached: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> },
  held: { session?: SessionId },
) =>
  Plugin.define(Plugin.api("acme/slow", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.archived,
        (value) =>
          value.session !== held.session || !value.archived
            ? Effect.succeed(value)
            : Effect.as(
                Effect.andThen(
                  Deferred.succeed(gate.reached, undefined),
                  Deferred.await(gate.release),
                ),
                value,
              ),
        { stage: "extend", timeout: Duration.minutes(1) },
      ),
  });

describe("a parent's message to a child whose archive takes longer than 5 seconds", () => {
  it.effect("waits for the archive and reaches the child", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const gate = yield* makeGate;
      const held: { session?: SessionId } = {};
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const child = yield* spawned(R1, dir);
          yield* answer(models, child, text("ok"));
          yield* until(R1, reported(1));
          held.session = child;
          const archiving = yield* Effect.forkScoped(archive(child));
          yield* Deferred.await(gate.reached);
          const sending = yield* Effect.forkScoped(
            sendDirectly({ child, prompt: "try X", session: R1 }),
          );
          yield* settle;
          yield* TestClock.adjust(Duration.seconds(10));
          yield* Deferred.succeed(gate.release, undefined);
          yield* Fiber.join(archiving);
          return (yield* Fiber.join(sending))._tag;
        }),
        { more: [slowArchive(gate, held)] },
      );
      expect(seen).toBe("Sent");
    }).pipe(Effect.scoped),
  );
});
