import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionId } from "@usepico/transcript/api";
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
        expect(now?.map(({ session, from, text }) => ({ session, from, text }))).toStrictEqual([
          { session: s2, from: s1, text: "hello" },
        ]);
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
        expect(draft).toMatchObject({ session: s2, from: s1, text: "hello again" });
        expect(ids(draft?.images ?? [])).toStrictEqual(ids(a === undefined ? [] : [a]));
        expect(yield* textOf(next, s2, a)).toBe("image/png: image a");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves one draft with its image whichever of the statements a page that goes handed over the database ran",
    () =>
      Effect.gen(function* () {
        for (const ran of [0, 1, 2]) {
          const file = yield* deviceFile;
          const window = yield* openDrafts(file);
          yield* window.drafts.begin(s1, workspace);
          yield* window.drafts.update(s1, typed("hello"));
          const [a] = yield* window.drafts.attach(s1, [png("a.png", "image a")]);
          yield* window.written;
          const busy = yield* Deferred.make<void>();
          yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
          yield* Effect.yieldNow;
          yield* Effect.forkChild(window.drafts.move(s1, s2));
          yield* window.stored;
          const handed = window.leave();
          expect(handed).toHaveLength(2);
          yield* Deferred.succeed(busy, undefined);
          yield* window.close;

          const database = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
          const sql = Context.get(database, SqlClient.SqlClient);
          for (const statement of handed.slice(0, ran)) yield* sql.unsafe(...statement.compile());

          const next = yield* openDrafts(file);
          const all = (yield* allOf(next)) ?? [];
          expect(all.map(({ session }) => session)).toStrictEqual([ran === 0 ? s1 : s2]);
          expect(all[0]?.text).toBe("hello");
          expect(yield* textOf(next, all[0]?.session ?? s1, a)).toBe("image/png: image a");
          yield* next.close;
        }
      }).pipe(Effect.scoped),
  );

  it.effect("stores an image whose bytes were not read yet under the new id", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openDrafts(file);
      yield* window.drafts.begin(s1, workspace);
      const slow = Promise.withResolvers<ArrayBuffer>();
      const image = Object.assign(png("a.png", ""), { arrayBuffer: () => slow.promise });
      const [a] = yield* window.drafts.attach(s1, [image]);
      yield* Effect.forkChild(window.drafts.move(s1, s2));
      yield* window.stored;
      slow.resolve(new TextEncoder().encode("image a").buffer);
      yield* window.written;
      yield* window.close;
      const next = yield* openDrafts(file);
      expect(yield* textOf(next, s2, a)).toBe("image/png: image a");
    }).pipe(Effect.scoped),
  );
});
