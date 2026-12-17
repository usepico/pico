import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  begin,
  create,
  dataDir,
  J1,
  J2,
  J3,
  S1,
  S2,
  scriptedModels,
  settle,
  stops,
} from "../test/jobs.ts";

const states = (session: typeof S1) =>
  Effect.map(Actions.call(JobsApi.actions.list, { session }), ({ jobs }) =>
    jobs.map(({ id, state }) => ({ id, state })).toSorted((a, b) => a.id.localeCompare(b.id)),
  );

describe("archiving a session", () => {
  it.effect(
    "cancels the session's running jobs through their owners and leaves other sessions' jobs and unarchiving alone",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* begin({ id: J3, session: S2, title: "bun build" });
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const stopped = yield* stops({});
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: false });
            yield* settle;
            return {
              stopped: stopped.map(({ job }) => job).toSorted(),
              again: (yield* stops({})).length,
              s1: yield* states(S1),
              s2: yield* states(S2),
            };
          }),
        );
        expect(seen).toStrictEqual({
          stopped: [J1, J2],
          again: 2,
          s1: [
            { id: J1, state: "cancelled" },
            { id: J2, state: "cancelled" },
          ],
          s2: [{ id: J3, state: "running" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cancels the running jobs of a session whose archive entry pico wrote before it stopped, when pico next starts",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S2, title: "bun build" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "archive", data: { archived: true } }],
            });
          }),
        );
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const stopped = yield* Effect.repeat(stops({}), { until: (all) => all.length > 0 });
            yield* settle;
            return {
              stopped: stopped.map(({ job }) => job),
              s1: yield* states(S1),
              s2: yield* states(S2),
            };
          }),
        );
        expect(seen).toStrictEqual({
          stopped: [J1],
          s1: [{ id: J1, state: "cancelled" }],
          s2: [{ id: J2, state: "running" }],
        });
      }).pipe(Effect.scoped),
  );
});
