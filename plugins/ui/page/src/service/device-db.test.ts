// @vitest-environment happy-dom
import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { deviceDb } from "@usepico/ui-page/browser";
import { Leaving } from "@usepico/ui-page/front-end";

const held = "NoModificationAllowedError: Failed to execute 'createSyncAccessHandle'";
const heldInWebKit = "InvalidStateError: The object is in an invalid state.";

// The browser's Worker, as a database worker that says what it cannot open with, one reason for each
// worker started, and once none is left runs the statements it is handed on SQLite.
const workers = (reasons: ReadonlyArray<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const left = [...reasons];
      const running = new Set<number>();
      const seen = { started: 0, most: 0 };
      const database = new Database(":memory:");
      class DatabaseWorker extends EventTarget {
        readonly #nth = ++seen.started;
        constructor() {
          super();
          running.add(this.#nth);
          seen.most = Math.max(seen.most, running.size);
          const reason = left.shift();
          queueMicrotask(() => this.#say(reason === undefined ? ["ready"] : ["failed", reason]));
        }
        #say(data: unknown) {
          this.dispatchEvent(new MessageEvent("message", { data }));
        }
        postMessage(message: ReadonlyArray<unknown>) {
          const [id, sql, params] = message as [number | string, string, Array<never>];
          if (typeof id === "string") return;
          let answer: ReadonlyArray<unknown>;
          try {
            const statement = database.query(sql);
            const rows = statement.values(...params);
            answer = [id, undefined, [rows.map(() => statement.columnNames), rows]];
          } catch (error) {
            answer = [id, String(error), undefined];
          }
          queueMicrotask(() => this.#say(answer));
        }
        terminate() {
          running.delete(this.#nth);
        }
      }
      const own = globalThis.Worker;
      Object.assign(globalThis, { Worker: DatabaseWorker });
      return { own, seen, database };
    }),
    ({ own }) => Effect.sync(() => void Object.assign(globalThis, { Worker: own })),
  );

const opened = Effect.exit(Layer.build(deviceDb));

describe("the device database", () => {
  it.effect(
    "opens once the worker of the reloaded page let its files go, with one worker at a time",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* workers([held, heldInWebKit]);
        const opening = yield* Effect.forkChild(Layer.build(deviceDb));
        yield* TestClock.adjust("100 millis");
        const sql = Context.get(yield* Fiber.join(opening), SqlClient.SqlClient);
        expect(yield* sql`SELECT 1 AS one`).toStrictEqual([{ one: 1 }]);
        expect(seen).toStrictEqual({ started: 3, most: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect("says why it did not open when another window has its files for 3 s", () =>
    Effect.gen(function* () {
      const { seen } = yield* workers(Array(1_000).fill(held));
      const opening = yield* Effect.forkChild(opened);
      yield* TestClock.adjust("2900 millis");
      expect(opening.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("200 millis");
      const exit = yield* Fiber.join(opening);
      expect(Exit.isFailure(exit) && String(exit.cause)).toContain(
        `the device database could not open: ${held}`,
      );
      const { started } = seen;
      yield* TestClock.adjust("10 seconds");
      expect(seen.started).toBe(started);
    }).pipe(Effect.scoped),
  );

  it.effect("says at once why it did not open for any other reason", () =>
    Effect.gen(function* () {
      const { seen } = yield* workers(["no OPFS here"]);
      const exit = yield* opened;
      expect(Exit.isFailure(exit) && String(exit.cause)).toContain("no OPFS here");
      expect(seen.started).toBe(1);
    }).pipe(Effect.scoped),
  );
});

describe("the statements for when the page goes", () => {
  const goes = Effect.sync(() => void globalThis.dispatchEvent(new Event("pagehide")));

  // A page with a table, and statements that note what they are given when it goes.
  const page = Effect.gen(function* () {
    const { database } = yield* workers([]);
    const context = yield* Layer.build(deviceDb);
    const sql = Context.get(context, SqlClient.SqlClient);
    yield* sql`CREATE TABLE notes (text TEXT)`;
    const scope = yield* Scope.fork(yield* Effect.scope);
    const texts: Array<string> = [];
    yield* Context.get(context, Leaving)
      .run(() => texts.map((text) => sql`INSERT INTO notes VALUES (${text})`))
      .pipe(Scope.provide(scope));
    const notes = () => database.query("SELECT text FROM notes").values().flat();
    return { sql, scope, texts, notes };
  });

  it.effect("run as they are then, each kept, and none once their owner is gone", () =>
    Effect.gen(function* () {
      const { scope, texts, notes } = yield* page;
      texts.push("one", "two");
      yield* goes;
      expect(notes()).toStrictEqual(["one", "two"]);
      yield* Scope.close(scope, Exit.void);
      yield* goes;
      expect(notes()).toStrictEqual(["one", "two"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are kept beside another writer's open transaction, of which nothing stays, and leave it alone when there are none",
    () =>
      Effect.gen(function* () {
        const { sql, texts, notes } = yield* page;
        const writing = (text: string) =>
          sql.withTransaction(Effect.andThen(sql`INSERT INTO notes VALUES (${text})`, goes));
        yield* writing("whole");
        expect(notes()).toStrictEqual(["whole"]);
        texts.push("draft");
        yield* Effect.exit(writing("half"));
        expect(notes()).toStrictEqual(["whole", "draft"]);
      }).pipe(Effect.scoped),
  );
});
