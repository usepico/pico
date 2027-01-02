import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { deviceFile } from "../../../test/drafts.ts";
import { keptBy, lastOf, openPlaces, reload } from "../../../test/places.ts";

describe("the places of a tab", () => {
  it.effect("come back for the content they were kept for and for no other", () =>
    Effect.gen(function* () {
      const window = yield* openPlaces(yield* deviceFile);
      yield* keptBy(window, "tab-1", "a.txt", { top: 900 });
      yield* keptBy(window, "tab-1", "b.txt", { top: 300 });
      expect(yield* lastOf(window, "tab-1", "a.txt")).toStrictEqual({ top: 900 });
      expect(yield* lastOf(window, "tab-1", "b.txt")).toStrictEqual({ top: 300 });
      expect(yield* lastOf(window, "tab-1", "c.txt")).toBeNull();
      expect(yield* lastOf(window, "tab-2", "a.txt")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are kept by the root that mounted with the content, also when another replaced it",
    () =>
      Effect.gen(function* () {
        const window = yield* openPlaces(yield* deviceFile);
        const old = window.places.of("tab-1", "a.txt");
        const next = window.places.of("tab-1", "b.txt");
        yield* next.keep({ top: 1 });
        yield* old.keep({ top: 900 });
        expect(yield* next.last).toStrictEqual({ top: 1 });
        expect(yield* old.last).toStrictEqual({ top: 900 });
      }).pipe(Effect.scoped),
  );

  it.effect("are what the next window finds after the window closed", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file);
      yield* keptBy(window, "tab-1", "a.txt", { top: 900 });
      yield* window.places.written;
      yield* window.close;
      const next = yield* openPlaces(file);
      expect(yield* lastOf(next, "tab-1", "a.txt")).toStrictEqual({ top: 900 });
    }).pipe(Effect.scoped),
  );

  it.effect("are what the next window finds after a reload before the throttle wrote them", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file, "a/", "1 hour");
      yield* keptBy(window, "tab-1", "a.txt", { top: 100 });
      yield* keptBy(window, "tab-1", "a.txt", { top: 900 });
      expect(yield* window.rows).toStrictEqual([]);
      yield* reload(window, file);
      const next = yield* openPlaces(file);
      expect(yield* lastOf(next, "tab-1", "a.txt")).toStrictEqual({ top: 900 });
    }).pipe(Effect.scoped),
  );

  it.effect("write a tab's row once for the places kept between two writes", () =>
    Effect.gen(function* () {
      const window = yield* openPlaces(yield* deviceFile, "a/", "1 hour");
      for (let top = 0; top < 50; top++) yield* keptBy(window, "tab-1", "a.txt", { top });
      expect(window.leave()).toHaveLength(1);
      yield* window.places.written;
      expect(window.leave()).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.effect("of at most twenty contents stay for a tab, the one kept longest ago going first", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file);
      for (let n = 0; n <= 20; n++) yield* keptBy(window, "tab-1", `f${n}`, { top: n });
      expect(yield* lastOf(window, "tab-1", "f0")).toBeNull();
      yield* keptBy(window, "tab-1", "f1", { top: 100 });
      yield* keptBy(window, "tab-1", "new", { top: 7 });
      expect(yield* lastOf(window, "tab-1", "f1")).toStrictEqual({ top: 100 });
      expect(yield* lastOf(window, "tab-1", "f2")).toBeNull();
      yield* window.places.written;
      yield* window.close;
      const next = yield* openPlaces(file);
      expect(yield* lastOf(next, "tab-1", "f1")).toStrictEqual({ top: 100 });
      expect(yield* lastOf(next, "tab-1", "f2")).toBeNull();
      expect(yield* lastOf(next, "tab-1", "f3")).toStrictEqual({ top: 3 });
    }).pipe(Effect.scoped),
  );

  it.effect("keep the content just kept when it is kept again with the same place", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file);
      for (let n = 0; n < 20; n++) yield* keptBy(window, "tab-1", `f${n}`, { top: n });
      yield* keptBy(window, "tab-1", "f0", { top: 0 });
      yield* keptBy(window, "tab-1", "new", { top: 7 });
      expect(yield* lastOf(window, "tab-1", "f0")).toStrictEqual({ top: 0 });
      expect(yield* lastOf(window, "tab-1", "f1")).toBeNull();
      yield* window.places.written;
      yield* window.close;
      const next = yield* openPlaces(file);
      expect(yield* lastOf(next, "tab-1", "f0")).toStrictEqual({ top: 0 });
      expect(yield* lastOf(next, "tab-1", "f1")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("of a tab that is not in the restored layout go at start, and stay gone", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file);
      yield* keptBy(window, "tab-1", "a.txt", { top: 900 });
      yield* keptBy(window, "tab-2", "a.txt", { top: 500 });
      yield* window.places.written;
      yield* window.close;
      const next = yield* openPlaces(file);
      yield* next.places.keepOnly(["tab-1"]);
      expect(yield* lastOf(next, "tab-2", "a.txt")).toBeNull();
      expect(yield* lastOf(next, "tab-1", "a.txt")).toStrictEqual({ top: 900 });
      expect(yield* next.rows).toStrictEqual(["tab-1"]);
      yield* keptBy(next, "tab-2", "b.txt", { top: 1 });
      yield* next.places.written;
      yield* next.close;
      const third = yield* openPlaces(file);
      expect(yield* lastOf(third, "tab-2", "a.txt")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("of another pico stay", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const mine = yield* openPlaces(file, "a/");
      yield* keptBy(mine, "tab-1", "a.txt", { top: 1 });
      yield* mine.places.written;
      yield* mine.close;
      const other = yield* openPlaces(file, "b/");
      yield* other.places.keepOnly([]);
      yield* other.close;
      const again = yield* openPlaces(file, "a/");
      expect(yield* lastOf(again, "tab-1", "a.txt")).toStrictEqual({ top: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect("are unreadable in one row and fine in the others", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openPlaces(file);
      yield* keptBy(window, "tab-1", "a.txt", { top: 1 });
      yield* keptBy(window, "tab-2", "a.txt", { top: 2 });
      yield* window.places.written;
      yield* window.sql`UPDATE device_tab_places SET places = 'not json' WHERE tab = 'tab-1'`;
      yield* window.close;
      const next = yield* openPlaces(file);
      expect(yield* lastOf(next, "tab-1", "a.txt")).toBeNull();
      expect(yield* lastOf(next, "tab-2", "a.txt")).toStrictEqual({ top: 2 });
    }).pipe(Effect.scoped),
  );

  it.effect("are kept in memory when the device cannot store them", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const first = yield* openPlaces(file);
      yield* first.sql`DROP TABLE device_tab_places`;
      yield* first.sql`CREATE VIEW device_tab_places AS SELECT 1 AS pico`;
      yield* first.close;
      const window = yield* openPlaces(file);
      yield* keptBy(window, "tab-1", "a.txt", { top: 900 });
      yield* window.places.written;
      yield* window.places.keepOnly(["tab-1"]);
      expect(yield* lastOf(window, "tab-1", "a.txt")).toStrictEqual({ top: 900 });
    }).pipe(Effect.scoped),
  );
});
