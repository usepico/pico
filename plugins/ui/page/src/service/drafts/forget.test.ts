import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { SessionId } from "@usepico/transcript/api";
import { deviceFile, s1, s2, typed } from "../../../test/drafts.ts";

const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");

const open = (file: string) =>
  Effect.gen(function* () {
    const db = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
    const context = yield* Layer.build(
      DraftsLive.pipe(Layer.provideMerge(DraftStore.layer("a/"))),
    ).pipe(Effect.provideContext(Context.add(db, Leaving, Leaving.of({ run: () => Effect.void }))));
    return {
      drafts: Context.get(context, Drafts),
      store: Context.get(context, DraftStore),
      sql: Context.get(db, SqlClient.SqlClient),
    };
  });

for (const sent of [false, true])
  it.effect(`forgetting the session a draft moved away from keeps the draft, sent=${sent}`, () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const { drafts, store } = yield* open(file);
      yield* drafts.begin(s1, null);
      yield* drafts.update(s1, typed("first"));
      expect(yield* drafts.move(s1, s2)).toBe(s2);
      if (sent) {
        yield* drafts.update(s2, (d) => ({ ...d, start: null, text: "", messages: [] }));
        yield* store.written;
      }
      yield* drafts.update(s2, typed("unsent words"));
      yield* store.written;
      yield* store.forget([s1]);
      expect((yield* drafts.of(s2)).text).toBe("unsent words");
      const next = yield* open(file);
      yield* next.store.forget([s1]);
      expect((yield* next.drafts.of(s2)).text).toBe("unsent words");
      yield* next.store.written;
      expect((yield* (yield* open(file)).drafts.of(s2)).text).toBe("unsent words");
    }).pipe(Effect.scoped),
  );

it.effect("forgetting the session a draft is at removes it, here and on the device", () =>
  Effect.gen(function* () {
    const file = yield* deviceFile;
    const { drafts, store } = yield* open(file);
    yield* drafts.begin(s1, null);
    yield* drafts.update(s1, typed("first"));
    expect(yield* drafts.move(s1, s2)).toBe(s2);
    yield* store.written;
    yield* store.forget([s2]);
    expect((yield* drafts.of(s2)).text).toBe("");
    yield* store.written;
    expect((yield* (yield* open(file)).drafts.of(s2)).text).toBe("");
  }).pipe(Effect.scoped),
);

it.effect(
  "a forget that failed removes the row when it is asked again, and not a row that moved on",
  () =>
    Effect.gen(function* () {
      const { drafts, store, sql } = yield* open(yield* deviceFile);
      yield* drafts.update(s1, typed("stays"));
      yield* drafts.update(s2, typed("unsent"));
      yield* drafts.move(s1, s3);
      yield* store.written;
      yield* sql`CREATE TRIGGER stuck BEFORE DELETE ON device_drafts BEGIN SELECT RAISE(ABORT, 'full'); END`;
      expect((yield* Effect.exit(store.forget([s2, s1])))._tag).toBe("Failure");
      yield* sql`DROP TRIGGER stuck`;
      yield* store.forget([s2, s1]);
      yield* store.written;
      expect(yield* sql`SELECT draft ->> 'text' AS text FROM device_drafts`).toStrictEqual([
        { text: "stays" },
      ]);
      expect((yield* drafts.of(s3)).text).toBe("stays");
    }).pipe(Effect.scoped),
);

it.effect(
  "a forget of the session a draft is moving away from keeps the draft at the new one",
  () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const { drafts, store, sql } = yield* open(file);
      yield* drafts.update(s1, typed("first"));
      yield* store.written;
      const busy = yield* Deferred.make<void>();
      yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
      yield* Effect.yieldNow;
      const moving = yield* Effect.forkChild(drafts.move(s1, s2));
      yield* Effect.yieldNow;
      const forgetting = yield* Effect.forkChild(store.forget([s1]));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(busy, undefined);
      expect(yield* Fiber.join(moving)).toBe(s2);
      yield* Fiber.join(forgetting);
      expect((yield* drafts.of(s2)).text).toBe("first");
      yield* store.written;
      expect((yield* (yield* open(file)).drafts.of(s2)).text).toBe("first");
    }).pipe(Effect.scoped),
);
