import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Actions, Plugin } from "@usepico/kernel-api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId } from "@usepico/transcript/api";
import {
  archived,
  boot,
  create,
  eventually,
  removed,
  report,
  rowsOf,
  S1,
  scriptedModels,
  sessionsMounts,
  tempDir,
} from "../test/stats.ts";

const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

const Children = Action.define({
  description: "The parent and child of every child session that still exists.",
  stream: true,
  output: Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
});

const sessionsListing = (pairs: ReadonlyArray<{ parent: SessionId; child: SessionId }>) => {
  const Api = Plugin.api("pico/sessions", { actions: { children: Children } });
  return [
    "sessions",
    Plugin.define(Api, {
      setup: () => Effect.succeed({ children: { run: () => Effect.succeed(Stream.make(pairs)) } }),
    }),
  ] as const;
};

const parents = (dir: string) =>
  rowsOf(dir, "SELECT id, parent, parent_known FROM sessions ORDER BY id");

describe("the parent of a session", () => {
  it.effect(
    "is unknown while pico/sessions is off, none or the parent once it answers, and a known parent is never taken back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create(S1, "/work/one");
            yield* create(S2, "/work/two");
            yield* report();
          }),
        );
        expect(parents(dir)).toStrictEqual([
          { id: S1, parent: null, parent_known: 0 },
          { id: S2, parent: null, parent_known: 0 },
        ]);
        yield* boot({ dir, models, sources: [sessionsListing([])] }, report());
        expect(parents(dir)).toStrictEqual([
          { id: S1, parent: null, parent_known: 1 },
          { id: S2, parent: null, parent_known: 1 },
        ]);
        yield* boot(
          { dir, models, sources: [sessionsListing([{ parent: S1, child: S2 }])] },
          report(),
        );
        expect(parents(dir)).toStrictEqual([
          { id: S1, parent: null, parent_known: 1 },
          { id: S2, parent: S1, parent_known: 1 },
        ]);
        yield* boot({ dir, models, sources: [sessionsListing([])] }, report());
        yield* boot({ dir, models }, report());
        expect(parents(dir)).toStrictEqual([
          { id: S1, parent: null, parent_known: 1 },
          { id: S2, parent: S1, parent_known: 1 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is stored for a session that is new when pico/sessions is off, as unknown, and stays unknown until pico/sessions answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models, sources: [sessionsListing([])] },
          Effect.gen(function* () {
            yield* create(S1, "/work/one");
            yield* report();
          }),
        );
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create(S2, "/work/two");
            yield* report();
          }),
        );
        expect(parents(dir)).toStrictEqual([
          { id: S1, parent: null, parent_known: 1 },
          { id: S2, parent: null, parent_known: 0 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is stored for a child deleted on its own and for one deleted with its parent, whose nested delete finishes, with every session witnessed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const ids = yield* boot(
          { dir, models, sources: sessionsMounts },
          Effect.gen(function* () {
            yield* create(S1, dir);
            const spawned = (prompt: string) =>
              Effect.flatMap(
                Actions.call(SessionsApi.actions.spawn, { prompt, cwd: dir, session: S1 }),
                (answer) =>
                  answer._tag === "Spawned" ? Effect.succeed(answer.session) : Effect.die(answer),
              );
            const alone = yield* spawned("one");
            const withParent = yield* spawned("two");
            yield* archived(alone);
            expect(yield* removed(alone)).toStrictEqual({ _tag: "Deleted" });
            yield* archived(S1);
            expect(yield* removed(S1)).toStrictEqual({ _tag: "Deleted" });
            yield* eventually(dir, "SELECT session FROM deletions", 3);
            return { alone, withParent };
          }),
        );
        const sessions = rowsOf(dir, "SELECT id, parent, parent_known FROM sessions");
        expect(sessions).toHaveLength(3);
        expect(sessions).toContainEqual({ id: S1, parent: null, parent_known: 1 });
        expect(sessions).toContainEqual({ id: ids.alone, parent: S1, parent_known: 1 });
        expect(sessions).toContainEqual({ id: ids.withParent, parent: S1, parent_known: 1 });
        expect(rowsOf(dir, "SELECT count(DISTINCT session) AS n FROM witnessed")).toStrictEqual([
          { n: 3 },
        ]);
      }).pipe(Effect.scoped),
  );
});
