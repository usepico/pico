import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  allOf,
  deviceFile,
  ids,
  openDrafts,
  png,
  reload,
  s1,
  s2,
  textOf,
  typed,
} from "../../../test/drafts.ts";

// An image whose bytes come only once the test gives them.
const slowPng = (name: string) => {
  const read = Promise.withResolvers<ArrayBuffer>();
  const file = Object.assign(png(name, ""), { arrayBuffer: () => read.promise });
  return { file, read };
};

describe("the device database", () => {
  it.effect(
    "stores each text ahead of the images that wait, its own and those of another session, and an image as soon as it is read",
    () =>
      Effect.gen(function* () {
        const { drafts, sql, stored } = yield* openDrafts(yield* deviceFile);
        yield* sql`CREATE TABLE written (what TEXT)`;
        for (const [table, what] of [
          ["device_drafts", "new.draft ->> 'text'"],
          ["device_draft_images", "CAST(new.bytes AS TEXT)"],
        ])
          yield* sql.unsafe(`CREATE TRIGGER noted_${table} AFTER INSERT ON ${table}
            BEGIN INSERT INTO written VALUES (${what}); END`);
        const written = Effect.map(
          sql<{ readonly what: string }>`SELECT what FROM written`,
          (all) => all.map(({ what }) => what),
        );
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        const slow = slowPng("slow.png");
        yield* drafts.update(s1, typed("hello"));
        yield* drafts.attach(s1, [slow.file, png("b.png", "image b")]);
        yield* stored;
        yield* drafts.update(s2, typed("later"));
        yield* Deferred.succeed(busy, undefined);
        yield* stored;
        expect(yield* written).toStrictEqual(["hello", "later", "image b"]);
        slow.read.resolve(new TextEncoder().encode("slow image").buffer);
        yield* stored;
        expect((yield* written).slice(3)).toStrictEqual(["slow image"]);
      }).pipe(Effect.scoped),
  );
});

describe("a wait for the drafts to be written", () => {
  it.effect(
    "ends once the newest state of each draft and its images are stored, also of one changed during the wait",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, sql, stored, written } = window;
        yield* written;
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* drafts.update(s1, typed("hell"));
        const [a] = yield* drafts.attach(s1, [png("a.png", "a")]);
        yield* stored;
        const waiting = yield* Effect.forkChild(written);
        yield* stored;
        yield* drafts.update(s1, typed("hello"));
        yield* drafts.update(s2, typed("later"));
        yield* stored;
        expect(waiting.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(busy, undefined);
        yield* Fiber.join(waiting);
        yield* window.close;

        const next = yield* openDrafts(file);
        expect((yield* allOf(next))?.map(({ text }) => text)).toStrictEqual(["hello", "later"]);
        expect(yield* textOf(next, s1, a)).toBe("image/png: a");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends once what the user chose, discarded and brought back in the drafts of new sessions is stored, and the model chosen last",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, sql, stored, written } = window;
        const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
        const s4 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T4");
        const demo = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
        const site = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W2");
        const fable = { provider: "acme", model: "fable", effort: "high" };
        for (const session of [s1, s2, s3]) {
          yield* drafts.begin(session, demo);
          yield* drafts.attach(session, [png("a.png", session)]);
        }
        yield* drafts.discard(s3);
        yield* written;
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* drafts.update(s1, (draft) => ({
          ...draft,
          start: { workspace: site, model: fable },
        }));
        yield* drafts.discard(s2);
        yield* drafts.restore(s3);
        yield* drafts.begin(s4, site);
        yield* drafts.chose(fable);
        const waiting = yield* Effect.forkChild(written);
        yield* stored;
        expect(waiting.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(busy, undefined);
        yield* Fiber.join(waiting);
        yield* window.close;

        const next = yield* openDrafts(file);
        const all = (yield* allOf(next)) ?? [];
        expect(all.map(({ session, start }) => [session, start])).toStrictEqual([
          [s1, { workspace: site, model: fable }],
          [s3, { workspace: demo, model: null }],
          [s4, { workspace: site, model: null }],
        ]);
        expect(yield* textOf(next, s3, all[1]?.images[0])).toBe(`image/png: ${s3}`);
        expect(yield* next.images).toHaveLength(2);
        expect((yield* next.drafts.begin(s2, demo)).start?.model).toStrictEqual(fable);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tries again what could not be stored before, and ends when it fails again, with what can be stored stored",
    () =>
      Effect.gen(function* () {
        const { drafts, sql, stored, written, rows, images } = yield* openDrafts(yield* deviceFile);
        const [a] = yield* drafts.attach(s1, [png("a.png", "a")]);
        yield* stored;
        yield* sql.unsafe(`CREATE TRIGGER stuck BEFORE INSERT ON device_drafts WHEN new.session = '${s1}'
          BEGIN SELECT RAISE(ABORT, 'the row is stuck'); END`);
        yield* sql`CREATE TRIGGER full BEFORE INSERT ON device_draft_images
          BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
        yield* drafts.update(s1, typed("hello"));
        const [b] = yield* drafts.attach(s2, [png("b.png", "b")]);
        yield* stored;
        yield* sql`DROP TRIGGER full`;
        const both = [a, b].flatMap((image) => image ?? []);
        expect(yield* images).toStrictEqual(ids(both.slice(0, 1)));

        yield* written;
        expect(yield* images).toStrictEqual(ids(both));
        expect((yield* rows).join()).not.toContain("hello");
        const slow = slowPng("slow.png");
        yield* drafts.attach(s1, [slow.file]);
        yield* written;
        yield* sql`DROP TRIGGER stuck`;
        slow.read.resolve(new TextEncoder().encode("slow").buffer);
        yield* written;
        expect((yield* rows).join()).toContain("hello");
        expect(yield* images).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tries again to store the model chosen last, which the page that reloads hands over too while the database is busy",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, sql, stored } = window;
        const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
        const [low, high] = ["low", "high"].map((effort) => ({
          provider: "acme",
          model: "fable",
          effort,
        }));
        if (low === undefined || high === undefined) return;
        const nextModel = Effect.gen(function* () {
          const next = yield* openDrafts(file);
          return (yield* next.drafts.begin(s1, workspace)).start?.model;
        });
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* drafts.chose(high);
        yield* drafts.chose(low);
        yield* stored;
        yield* reload(window, file);
        expect(yield* nextModel).toStrictEqual(low);

        const other = yield* openDrafts(file);
        yield* other.sql`CREATE TRIGGER full BEFORE INSERT ON device_last_models
          BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
        yield* other.drafts.chose(high);
        yield* other.stored;
        yield* other.sql`DROP TRIGGER full`;
        expect(other.leave()).toHaveLength(1);
        yield* other.written;
        expect(other.leave()).toStrictEqual([]);
        expect(yield* nextModel).toStrictEqual(high);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on until an image still being read is stored, while every text and the other images are",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, stored, written, rows, images } = window;
        const slow = slowPng("slow.png");
        const [a, b] = yield* drafts.attach(s1, [slow.file, png("b.png", "b")]);
        const waiting = yield* Effect.forkChild(written);
        yield* drafts.update(s2, typed("later"));
        const [c] = yield* drafts.attach(s2, [png("c.png", "c")]);
        yield* stored;
        const others = [b, c].flatMap((image) => image ?? []);
        expect([(yield* rows).length, yield* images]).toStrictEqual([2, ids(others)]);
        expect(waiting.pollUnsafe()).toBeUndefined();

        slow.read.resolve(new TextEncoder().encode("a").buffer);
        yield* Fiber.join(waiting);
        expect(yield* textOf(window, s1, a)).toBe("image/png: a");
        expect(yield* images).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends with an image stored whose read ended at any step of the wait",
    () =>
      Effect.gen(function* () {
        const lost: Array<number> = [];
        for (let step = 0; step < 100; step += 1) {
          const file = yield* deviceFile;
          const window = yield* openDrafts(file);
          const slow = slowPng("slow.png");
          const [a] = yield* window.drafts.attach(s1, [slow.file]);
          // Counted in tasks, not in the operations of a fiber, so that no point between two is skipped.
          const readAfter = (tasks: number): unknown =>
            tasks === 0
              ? slow.read.resolve(new TextEncoder().encode("a").buffer)
              : setImmediate(() => readAfter(tasks - 1));
          readAfter(step);
          yield* window.written;
          yield* window.close;
          const next = yield* openDrafts(file);
          if ((yield* textOf(next, s1, a)) !== "image/png: a") lost.push(step);
          yield* next.close;
        }
        expect(lost).toStrictEqual([]);
      }).pipe(
        // Lets another fiber run between any two operations, as the scheduler may.
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
        Effect.scoped,
      ),
    30_000,
  );

  it.effect("ends, with the other images stored, when an image cannot be read", () =>
    Effect.gen(function* () {
      const { drafts, written, images } = yield* openDrafts(yield* deviceFile);
      const gone = slowPng("gone.png");
      const [, b] = yield* drafts.attach(s1, [gone.file, png("b.png", "b")]);
      gone.read.reject(new Error("the file is gone"));
      yield* written;
      expect(yield* images).toStrictEqual(ids(b === undefined ? [] : [b]));
    }).pipe(Effect.scoped),
  );
});
