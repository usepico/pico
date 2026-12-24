import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions, type ActionFailed } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, fable, S1, S2, S3, tempDir } from "../test/workspaces.ts";

const { watch, sessions, open, patch } = WorkspacesApi.actions;

const itemsOf = <A>(stream: Stream.Stream<A, ActionFailed>) =>
  Effect.gen(function* () {
    const items = yield* Queue.unbounded<A>();
    yield* Effect.forkScoped(Stream.runForEach(stream, (item) => Queue.offer(items, item)));
    // @effect-diagnostics-next-line returnEffectInGen:off -- callers run the take once per item
    return Queue.take(items);
  });

const unknown = WorkspaceId.make("01KDVDP000000000000000000Z");

describe("watch", () => {
  it.effect(
    "first delivers the list that list answers, then the whole new list after each create and patch, for archived or not",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const next = yield* itemsOf(yield* Actions.subscribe(watch, {}));
            const items = [yield* next];
            const w = yield* create("demo", ["/tmp/demo"]);
            items.push(yield* next);
            yield* Actions.call(patch, { id: w, name: "renamed" });
            items.push(yield* next);
            yield* Actions.call(patch, { id: w, archived: true });
            items.push(yield* next);
            const archived = yield* itemsOf(yield* Actions.subscribe(watch, { archived: true }));
            return { w, items, archived: yield* archived };
          }),
        );
        const demo = { id: seen.w, name: "demo", projects: ["/tmp/demo"], archived: false };
        expect(seen.items).toStrictEqual([[], [demo], [{ ...demo, name: "renamed" }], []]);
        expect(seen.archived).toStrictEqual([{ ...demo, name: "renamed", archived: true }]);
      }).pipe(Effect.scoped),
  );
});

describe("sessions", () => {
  it.effect(
    "first delivers the workspace's sessions, then the whole new list after each session that opens there in the order they first opened, nothing for one opened again, and the list without a session once it is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w = yield* create("demo", []);
            const other = yield* create("other", []);
            const next = yield* itemsOf(yield* Actions.subscribe(sessions, { workspace: w }));
            const items = [yield* next];
            const opened = yield* Actions.call(open, { workspace: w, session: S2 });
            items.push(yield* next);
            yield* Actions.call(open, { workspace: w, session: S1 });
            items.push(yield* next);
            yield* Actions.call(open, { workspace: w, session: S2 });
            yield* Actions.call(open, { workspace: other, session: S3 });
            const cwd = opened._tag === "Opened" ? opened.cwd : "";
            yield* Actions.call(LoopApi.actions.create, { id: S2, cwd, model: fable });
            yield* Actions.call(LoopApi.actions.archive, { session: S2, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S2 });
            items.push(yield* next);
            return items;
          }),
        );
        expect(seen).toStrictEqual([[], [S2], [S2, S1], [S1]]);
      }).pipe(Effect.scoped),
  );

  it.effect("fails naming the id when no workspace has it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const failed = yield* asUi(dir, () =>
        Effect.match(Actions.subscribe(sessions, { workspace: unknown }), {
          onFailure: ({ message }) => message,
          onSuccess: () => "subscribed",
        }),
      );
      expect(failed).toBe(`no workspace has the id ${unknown}`);
    }).pipe(Effect.scoped),
  );
});
