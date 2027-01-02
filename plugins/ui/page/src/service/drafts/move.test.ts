import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { DraftMessageState, headOf } from "@usepico/ui/client";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  allOf,
  deviceFile,
  ids,
  openDrafts,
  png,
  s1,
  s2,
  textOf,
  typed,
} from "../../../test/drafts.ts";

const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

describe("a draft that moves to another id", () => {
  it.effect(
    "is held by the new id alone with its text, start and images, stored in the device database, and answers to the old id",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, images, rows } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("hello"));
        const [a] = yield* drafts.attach(s1, [png("a.png", "image a")]);
        yield* window.written;

        expect(yield* drafts.move(s1, s2)).toBe(s2);
        expect(yield* drafts.move(s1, s3)).toBe(s2);
        const now = yield* allOf(window);
        expect(
          now?.map(({ session, earlier, text }) => ({ session, earlier, text })),
        ).toStrictEqual([{ session: s2, earlier: [s1], text: "hello" }]);
        expect(yield* drafts.update(s1, typed("hello again"))).toMatchObject({
          session: s2,
          text: "hello again",
        });
        expect((yield* drafts.of(s2)).text).toBe("hello again");
        expect(yield* textOf(window, s1, a)).toBe("image/png: image a");
        yield* window.written;
        expect((yield* rows).map((row) => row.slice(0, 26))).toStrictEqual([s2]);
        expect(yield* images).toHaveLength(1);
        yield* window.close;

        const next = yield* openDrafts(file);
        const [draft] = (yield* allOf(next)) ?? [];
        expect(draft).toMatchObject({ session: s2, earlier: [s1], text: "hello again" });
        expect(ids(draft?.images ?? [])).toStrictEqual(ids(a === undefined ? [] : [a]));
        expect(yield* textOf(next, s2, a)).toBe("image/png: image a");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps every id it had, so each of them reaches the draft after two moves and a restart",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        yield* window.drafts.begin(s1, workspace);
        yield* window.drafts.update(s1, typed("hello"));
        expect(yield* window.drafts.move(s1, s2)).toBe(s2);
        expect(yield* window.drafts.move(s2, s3)).toBe(s3);
        expect((yield* window.drafts.update(s1, typed("by the first"))).session).toBe(s3);
        expect((yield* window.drafts.of(s2)).text).toBe("by the first");
        yield* window.written;
        yield* window.close;

        const next = yield* openDrafts(file);
        const [draft] = (yield* allOf(next)) ?? [];
        expect(draft).toMatchObject({ session: s3, earlier: [s1, s2], text: "by the first" });
        expect((yield* next.drafts.of(s1)).session).toBe(s3);
        expect(yield* Stream.runCollect(Stream.take(next.drafts.moves, 2))).toStrictEqual([
          { from: s1, to: s3 },
          { from: s2, to: s3 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("stores an image attached with the old id after the move under the new one", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openDrafts(file);
      yield* window.drafts.begin(s1, workspace);
      yield* window.drafts.move(s1, s2);
      const [a] = yield* window.drafts.attach(s1, [png("a.png", "image a")]);
      expect(yield* textOf(window, s1, a)).toBe("image/png: image a");
      expect(yield* textOf(window, s2, a)).toBe("image/png: image a");
      yield* window.written;
      expect((yield* window.images).length).toBe(1);
      yield* window.close;

      const next = yield* openDrafts(file);
      expect(yield* textOf(next, s2, a)).toBe("image/png: image a");
      expect(yield* textOf(next, s1, a)).toBe("image/png: image a");
    }).pipe(Effect.scoped),
  );

  it.effect("is discarded and restored by the old id as by the new one", () =>
    Effect.gen(function* () {
      const window = yield* openDrafts(yield* deviceFile);
      const { drafts } = window;
      yield* drafts.begin(s1, workspace);
      yield* drafts.move(s1, s2);
      expect(yield* drafts.discard(s1)).toBe(false);
      expect((yield* drafts.of(s2)).start).toBeNull();

      yield* drafts.begin(s3, workspace);
      yield* drafts.update(s3, typed("kept"));
      yield* drafts.move(s3, s1);
      expect(yield* drafts.discard(s3)).toBe(true);
      expect((yield* drafts.of(s1)).text).toBe("");
      yield* drafts.restore(s3);
      expect(yield* drafts.of(s1)).toMatchObject({ session: s1, text: "kept" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stays where it was, in memory and on the device, when the device cannot store the move",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, sql } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("hello"));
        yield* window.written;
        yield* sql`CREATE TRIGGER stuck BEFORE UPDATE ON device_drafts
        BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
        expect(yield* drafts.move(s1, s2)).toBe(s1);
        expect(yield* drafts.of(s1)).toMatchObject({ session: s1, text: "hello" });
        expect((yield* allOf(window))?.map(({ session }) => session)).toStrictEqual([s1]);
        yield* window.close;
        const next = yield* openDrafts(file);
        expect((yield* allOf(next))?.map(({ session }) => session)).toStrictEqual([s1]);
        yield* next.sql`DROP TRIGGER stuck`;
        expect(yield* next.drafts.move(s1, s2)).toBe(s2);
      }).pipe(Effect.scoped),
  );

  it.effect("tells each move to a reader that is busy meanwhile, once and in order", () =>
    Effect.gen(function* () {
      const window = yield* openDrafts(yield* deviceFile);
      const { drafts } = window;
      const ids = [4, 5, 6].map((n) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`));
      const gate = yield* Deferred.make<void>();
      const reading = yield* Effect.forkChild(
        Stream.runCollect(
          drafts.moves.pipe(
            Stream.take(3),
            Stream.tap(() => Deferred.await(gate)),
          ),
        ),
      );
      yield* Effect.yieldNow;
      for (const [at, from] of [s1, s2, s3].entries()) {
        yield* drafts.begin(from, workspace);
        yield* drafts.move(from, ids[at] ?? s1);
      }
      yield* Deferred.succeed(gate, undefined);
      expect(yield* Fiber.join(reading)).toStrictEqual([
        { from: s1, to: ids[0] },
        { from: s2, to: ids[1] },
        { from: s3, to: ids[2] },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("stores an image attached while the move waits for the database under the new id", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openDrafts(file);
      yield* window.drafts.begin(s1, workspace);
      yield* window.written;
      const busy = yield* Deferred.make<void>();
      yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      const moving = yield* Effect.forkChild(window.drafts.move(s1, s2));
      yield* window.stored;
      const slow = Promise.withResolvers<ArrayBuffer>();
      const image = Object.assign(png("a.png", ""), { arrayBuffer: () => slow.promise });
      const [a] = yield* window.drafts.attach(s1, [image]);
      yield* Deferred.succeed(busy, undefined);
      expect(yield* Fiber.join(moving)).toBe(s2);
      slow.resolve(new TextEncoder().encode("image a").buffer);
      yield* window.written;
      yield* window.close;
      const next = yield* openDrafts(file);
      expect(yield* textOf(next, s2, a)).toBe("image/png: image a");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "holds a letter typed under the old id while the move waits for the database once, under the new id, also after a restart",
    () =>
      Effect.gen(function* () {
        for (let round = 0; round < 10; round += 1) {
          const [from, to] = [
            SessionId.make(`01KDVDNA006WS0A7AS7VS1T${String(round).padStart(3, "A")}`),
            SessionId.make(`01KDVDNA006WS0A7AS7VS1T${String(round).padStart(3, "B")}`),
          ];
          const file = yield* deviceFile;
          const window = yield* openDrafts(file);
          yield* window.drafts.begin(from, workspace);
          yield* window.drafts.update(from, typed("hello"));
          yield* window.written;
          const busy = yield* Deferred.make<void>();
          yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
          yield* Effect.yieldNow;
          const moving = yield* Effect.forkChild(window.drafts.move(from, to));
          yield* window.stored;
          yield* window.drafts.update(from, typed("hello!"));
          yield* window.stored;
          yield* Deferred.succeed(busy, undefined);
          expect(yield* Fiber.join(moving)).toBe(to);
          yield* window.drafts.update(from, typed("hello!!"));
          yield* window.written;
          expect((yield* window.rows).map((row) => row.slice(0, 26))).toStrictEqual([to]);
          yield* window.close;
          const next = yield* openDrafts(file);
          const all = (yield* allOf(next)) ?? [];
          expect(all.map(({ session, text }) => [session, text])).toStrictEqual([[to, "hello!!"]]);
          yield* next.close;
        }
      }).pipe(Effect.scoped),
  );

  for (const when of [
    "before the database ran the move",
    "after it ran the move and before the window switched",
    "after the window switched",
  ] as const)
    it.effect(
      `keeps the newest text, the message and every image, under the new id alone, when the page goes ${when}, with a letter typed and an image attached while the move is under way`,
      () =>
        Effect.gen(function* () {
          const file = yield* deviceFile;
          const window = yield* openDrafts(file);
          const { drafts } = window;
          yield* drafts.begin(s1, workspace);
          const [a] = yield* drafts.attach(s1, [png("a.png", "image a")]);
          yield* drafts.update(s1, (draft) => ({
            ...draft,
            text: "hello",
            images: [],
            messages: [
              {
                id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
                text: "sent one",
                images: a === undefined ? [] : [a],
                state: DraftMessageState.Sending(),
              },
            ],
          }));
          yield* window.written;
          const during = Effect.gen(function* () {
            yield* drafts.update(s1, typed("hello!"));
            return yield* drafts.attach(s1, [png("b.png", "image b")]);
          });
          let b: Effect.Success<typeof during> | undefined;
          const database = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
          const sql = Context.get(database, SqlClient.SqlClient);
          if (when === "after the window switched") {
            yield* drafts.move(s1, s2);
            b = yield* during;
            yield* window.written;
            yield* window.close;
          } else {
            const busy = yield* Deferred.make<void>();
            yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
            yield* Effect.yieldNow;
            yield* Effect.forkChild(drafts.move(s1, s2));
            yield* window.stored;
            b = yield* during;
            yield* window.stored;
            const handed = window.leave();
            yield* window.close;
            if (when !== "before the database ran the move")
              yield* sql`UPDATE device_drafts SET draft = json_set(draft, '$.session', ${s2}) WHERE id = ${s1}`;
            for (const statement of handed) yield* sql.unsafe(...statement.compile());
          }

          const next = yield* openDrafts(file);
          const all = (yield* allOf(next)) ?? [];
          const where = when === "after the window switched" ? s2 : s1;
          expect(all.map(({ session, text }) => [session, text])).toStrictEqual([
            [where, "hello!"],
          ]);
          expect(all[0]?.messages.map(({ text, state }) => [text, state._tag])).toStrictEqual([
            ["sent one", "Interrupted"],
          ]);
          expect(yield* textOf(next, where, a)).toBe("image/png: image a");
          expect(yield* textOf(next, where, b?.[0])).toBe("image/png: image b");
          expect((yield* next.rows).map((row) => row.slice(0, 26))).toStrictEqual([where]);
        }).pipe(Effect.scoped),
    );

  it.effect(
    "that was sent and is empty still leads the old id to the session it moved to, for a later message and a typed text",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("first"));
        yield* drafts.move(s1, s2);
        yield* drafts.update(s2, (d) => ({ ...d, start: null, text: "", messages: [] }));
        expect(yield* drafts.move(s1, s3)).toBe(s2);
        yield* drafts.update(s2, (d) => ({
          ...d,
          messages: [
            {
              id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
              text: "later",
              images: [],
              state: DraftMessageState.Sending(),
            },
          ],
        }));
        expect(headOf((yield* allOf(window)) ?? [], s1)).toBe(s2);
        yield* drafts.update(s2, (d) => ({ ...d, messages: [] }));
        expect(yield* drafts.update(s1, typed("typed through the old id"))).toMatchObject({
          session: s2,
          text: "typed through the old id",
        });
        expect(
          (yield* allOf(window))?.map(({ session, earlier }) => [session, earlier]),
        ).toStrictEqual([[s2, [s1]]]);
        yield* window.written;
        yield* window.close;
        const next = yield* openDrafts(file);
        expect((yield* next.drafts.of(s2)).text).toBe("typed through the old id");
        expect((yield* next.drafts.of(s1)).session).toBe(s2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves no row on the device when the draft was emptied while its move was written",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts } = window;
        yield* drafts.update(s1, typed("first"));
        yield* window.written;
        const busy = yield* Deferred.make<void>();
        yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        const moving = yield* Effect.forkChild(drafts.move(s1, s2));
        yield* window.stored;
        yield* drafts.update(s1, typed(""));
        yield* Deferred.succeed(busy, undefined);
        yield* Fiber.join(moving);
        yield* window.written;
        expect(yield* window.rows).toStrictEqual([]);
        expect(yield* allOf(yield* openDrafts(file))).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
