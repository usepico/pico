import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";
import { UnreadApi } from "../src/api.ts";
import {
  answer,
  asker,
  asking,
  asUnread,
  client,
  endOf,
  fable,
  firstList,
  I1,
  I2,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  tempDir,
  text,
  until,
} from "../test/unread.ts";

const { create, send } = LoopApi.actions;

const finish = (
  models: Parameters<typeof answer>[0],
  session: typeof S1,
  id: typeof I1,
  count: number,
) =>
  Effect.gen(function* () {
    yield* Actions.call(send, { session, id, text: "go" });
    yield* answer(models, text("done"));
    yield* until(session, runEnds(count));
  });

describe("pico/unread when it starts", () => {
  it.effect(
    "counts a session that ended before it was first on as read, also after a restart, and a session that ends while it is off as unread once it is on again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            for (const id of [S1, S2, S9]) {
              yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
              yield* finish(models, id, I1, 1);
            }
          }),
          { dir, on: false },
        );
        for (let round = 0; round < 2; round += 1) {
          expect(
            yield* asUnread(
              yield* scriptedModels,
              Effect.andThen(
                Actions.call(UnreadApi.actions.read, { session: S1, through: Seq.make(1) }),
                firstList,
              ),
              { dir },
            ),
          ).toStrictEqual([]);
        }
        yield* asUnread(models, finish(models, S2, I2, 2), { dir, on: false });
        const marked = yield* asUnread(yield* scriptedModels, firstList, { dir });
        expect(marked.map(({ session, mark }) => [session, mark])).toStrictEqual([[S2, "unread"]]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a position that was reported across a restart", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUnread(
        models,
        Effect.gen(function* () {
          const a = yield* client;
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* finish(models, S1, I1, 1);
          yield* a.row(S1, { mark: "unread" });
          const end = yield* endOf(S1);
          yield* Actions.call(UnreadApi.actions.read, { session: S1, through: end });
          yield* a.none(S1);
        }),
        { dir },
      );
      expect(yield* asUnread(yield* scriptedModels, firstList, { dir })).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "turning it off breaks chat, ask and delete, and pico/loop/states still says that the session needs the user",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const row = yield* asUnread(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "go" });
            yield* answer(models, asking);
            yield* until(S1, runEnds(1));
            const rows = yield* Effect.scoped(
              Effect.flatMap(Actions.subscribe(LoopApi.actions.states, {}), (states) =>
                Effect.flatMap(Stream.runHead(states), (head) =>
                  Effect.orDie(Effect.fromOption(head)),
                ),
              ),
            );
            yield* Actions.call(LoopApi.actions.archive, { session: S2, archived: true });
            return rows.find(({ session }) => session === S1);
          }),
          { on: false, more: asker },
        );
        expect(row).toMatchObject({
          running: false,
          needsUser: true,
          end: { tag: "WaitingForUser" },
        });
      }).pipe(Effect.scoped),
  );
});
