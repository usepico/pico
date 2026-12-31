import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Copies } from "@usepico/ui/client";
import { CopyStore } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

const MB = 1024 * 1024;
const megabytes = (count: number, fill = 1) => new Uint8Array(count * MB).fill(fill);

// A device whose copies may total 10 MB, whose database is in memory.
const device = (limit = 10 * MB) =>
  Effect.gen(function* () {
    const database = yield* Layer.build(deviceDbAt());
    const sql = Context.get(database, SqlClient.SqlClient);
    const store = yield* CopyStore.pipe(
      Effect.provide(CopyStore.layer("/pico/", limit)),
      Effect.provideContext(database),
    );
    const rows = sql.unsafe<{ readonly n: number }>(
      "SELECT (SELECT COUNT(*) FROM device_copies) AS n",
    );
    const bytes = Effect.map(
      sql.unsafe<{ readonly n: number }>(
        "SELECT COALESCE(SUM(LENGTH(bytes)), 0) AS n FROM device_copy_rows",
      ),
      ([row]) => row?.n ?? 0,
    );
    const recorded = Effect.map(
      sql.unsafe<{ readonly n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM device_copies"),
      ([row]) => row?.n ?? 0,
    );
    return { sql, store, count: Effect.map(rows, ([row]) => row?.n ?? 0), bytes, recorded };
  });

type Kept = Context.Service.Shape<typeof Copies>;

// A put whose read began just now.
const put = (copy: Kept, key: string, data: Uint8Array, part = "text") =>
  Effect.flatMap(copy.begin, (began) =>
    copy.put(key, part, { meta: `meta of ${key}`, data, began }),
  );

describe("the copies of a device", { timeout: 30_000 }, () => {
  it.effect(
    "keeps bytes with their meta under a key and a part, and answers null for another",
    () =>
      Effect.gen(function* () {
        const { store } = yield* device();
        const copies = store.of("acme/a-ui");
        const data = new Uint8Array(2.5 * MB).fill(7);
        for (const at of [0, MB, 2 * MB, data.length - 1]) data[at] = at % 251;
        yield* copies.put("/w/a.txt", "text", { meta: "m1", data, began: yield* copies.begin });
        yield* copies.put("/w/a.txt", "bytes", {
          meta: "m2",
          data: Uint8Array.of(1),
          began: yield* copies.begin,
        });
        expect(yield* copies.get("/w/a.txt", "text")).toStrictEqual({ meta: "m1", data });
        expect((yield* copies.get("/w/a.txt", "bytes"))?.meta).toBe("m2");
        expect(yield* copies.get("/w/a.txt", "other")).toBeNull();
        expect(yield* copies.get("/w/b.txt", "text")).toBeNull();
        yield* copies.put("/w/empty", "text", {
          meta: "e",
          data: new Uint8Array(),
          began: yield* copies.begin,
        });
        expect(yield* copies.get("/w/empty", "text")).toStrictEqual({
          meta: "e",
          data: new Uint8Array(),
        });
      }),
  );

  it.effect("puts the newest content in the place of the old, once, whatever its size", () =>
    Effect.gen(function* () {
      const { store, count, bytes } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a.txt", megabytes(3, 1));
      yield* put(copies, "/w/a.txt", megabytes(1, 2));
      expect((yield* copies.get("/w/a.txt", "text"))?.data).toStrictEqual(megabytes(1, 2));
      expect(yield* count).toBe(1);
      expect(yield* bytes).toBe(MB);
    }),
  );

  it.effect(
    "keeps the copy of the later read when an older read arrives after it, and the older one pushes nothing out and deletes nothing",
    () =>
      Effect.gen(function* () {
        const { store, count } = yield* device();
        const copies = store.of("acme/a-ui");
        yield* put(copies, "/w/other", megabytes(5));
        const older = yield* copies.begin;
        const newer = yield* copies.begin;
        yield* copies.put("/w/a.txt", "text", { meta: "new", data: megabytes(5, 2), began: newer });
        yield* copies.put("/w/a.txt", "text", { meta: "old", data: megabytes(5, 1), began: older });
        yield* copies.put("/w/a.txt", "text", { meta: "huge", data: megabytes(11), began: older });
        expect(yield* copies.get("/w/a.txt", "text")).toStrictEqual({
          meta: "new",
          data: megabytes(5, 2),
        });
        expect(yield* copies.get("/w/other", "text")).not.toBeNull();
        expect(yield* count).toBe(2);
      }),
  );

  it.effect("keeps nothing of a put that began before a delete of its key", () =>
    Effect.gen(function* () {
      const { store, count, bytes } = yield* device();
      const copies = store.of("acme/a-ui");
      const began = yield* copies.begin;
      yield* copies.delete("/w/a.txt", yield* copies.begin);
      yield* copies.put("/w/a.txt", "text", { meta: "m", data: megabytes(1), began });
      expect(yield* copies.get("/w/a.txt", "text")).toBeNull();
      yield* put(copies, "/w/a.txt", megabytes(1));
      expect(yield* copies.get("/w/a.txt", "text")).not.toBeNull();
      expect([yield* count, yield* bytes]).toStrictEqual([1, MB]);
    }),
  );

  it.effect("leaves no bytes without a copy when its key is deleted while a put runs", () =>
    Effect.gen(function* () {
      const { store, count, bytes } = yield* device();
      const copies = store.of("acme/a-ui");
      const writing = yield* Effect.forkChild(put(copies, "/w/a.txt", megabytes(6)));
      while ((yield* bytes) === 0) yield* Effect.yieldNow;
      yield* copies.delete("/w/a.txt", yield* copies.begin);
      yield* Fiber.join(writing);
      expect(yield* copies.get("/w/a.txt", "text")).toBeNull();
      expect([yield* count, yield* bytes]).toStrictEqual([0, 0]);
    }),
  );

  it.effect(
    "never records fewer bytes than it holds, and never serves a mix, wherever a put stops",
    () =>
      Effect.gen(function* () {
        const { store, bytes, recorded } = yield* device();
        const copies = store.of("acme/a-ui");
        yield* put(copies, "/w/a.txt", megabytes(10, 1));
        for (const yields of [0, 2, 5, 12, 30]) {
          const writing = yield* Effect.forkChild(put(copies, "/w/a.txt", megabytes(7, 2)));
          for (let at = 0; at < yields; at++) yield* Effect.yieldNow;
          yield* Fiber.interrupt(writing);
          const got = yield* copies.get("/w/a.txt", "text");
          if (got !== null) {
            const first = got.data[0];
            expect(got.data.every((byte) => byte === first)).toBe(true);
          }
          expect(yield* bytes).toBeLessThanOrEqual(yield* recorded);
        }
      }),
  );

  it.effect(
    "removes the keys used longest ago, with every part, when the total passes the limit",
    () =>
      Effect.gen(function* () {
        const { store, bytes } = yield* device();
        const copies = store.of("acme/a-ui");
        for (const name of ["a", "b", "c"]) {
          yield* put(copies, `/w/${name}`, megabytes(2), "text");
          yield* put(copies, `/w/${name}`, megabytes(1), "file");
        }
        expect(yield* copies.get("/w/a", "file")).not.toBeNull();
        yield* put(copies, "/w/d", megabytes(2), "text");
        yield* put(copies, "/w/d", megabytes(1), "file");
        for (const part of ["text", "file"]) {
          expect(yield* copies.get("/w/b", part)).toBeNull();
          for (const name of ["a", "c", "d"])
            expect(yield* copies.get(`/w/${name}`, part)).not.toBeNull();
        }
        expect(yield* bytes).toBe(9 * MB);

        yield* put(copies, "/w/e", megabytes(4));
        expect(yield* bytes).toBeLessThanOrEqual(10 * MB);
        expect(yield* copies.get("/w/e", "text")).not.toBeNull();
      }),
  );

  it.effect(
    "does not keep a copy larger than the limit, pushes nothing out and drops the old one",
    () =>
      Effect.gen(function* () {
        const { store, count } = yield* device();
        const copies = store.of("acme/a-ui");
        yield* put(copies, "/w/a", megabytes(3));
        yield* put(copies, "/w/big", megabytes(1));
        yield* put(copies, "/w/big", megabytes(11));
        expect(yield* copies.get("/w/big", "text")).toBeNull();
        expect(yield* copies.get("/w/a", "text")).not.toBeNull();
        expect(yield* count).toBe(1);
      }),
  );

  it.effect("removes every part of a key and their bytes, and no other key", () =>
    Effect.gen(function* () {
      const { store, count, bytes } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a", megabytes(2), "text");
      yield* put(copies, "/w/a", megabytes(1), "bytes");
      yield* put(copies, "/w/b", megabytes(1));
      yield* copies.delete("/w/a", yield* copies.begin);
      expect(yield* copies.get("/w/a", "text")).toBeNull();
      expect(yield* copies.get("/w/a", "bytes")).toBeNull();
      expect(yield* copies.get("/w/b", "text")).not.toBeNull();
      expect(yield* count).toBe(1);
      expect(yield* bytes).toBe(MB);
    }),
  );

  it.effect(
    "keeps the copies of two plugins and of two picos apart, and counts them against one limit",
    () =>
      Effect.gen(function* () {
        const database = yield* Layer.build(deviceDbAt());
        const here = yield* CopyStore.pipe(
          Effect.provide(CopyStore.layer("/pico-a/", 10 * MB)),
          Effect.provideContext(database),
        );
        const there = yield* CopyStore.pipe(
          Effect.provide(CopyStore.layer("/pico-b/", 10 * MB)),
          Effect.provideContext(database),
        );
        const [a, b, c] = [here.of("acme/a-ui"), here.of("acme/b-ui"), there.of("acme/a-ui")];
        yield* put(a, "/w/x", Uint8Array.of(1));
        expect(yield* b.get("/w/x", "text")).toBeNull();
        expect(yield* c.get("/w/x", "text")).toBeNull();
        yield* put(b, "/w/x", Uint8Array.of(2));
        yield* put(c, "/w/x", Uint8Array.of(3));
        yield* b.delete("/w/x", yield* b.begin);
        expect((yield* a.get("/w/x", "text"))?.data).toStrictEqual(Uint8Array.of(1));
        expect((yield* c.get("/w/x", "text"))?.data).toStrictEqual(Uint8Array.of(3));

        yield* put(a, "/w/a", megabytes(4));
        yield* put(c, "/w/c", megabytes(4));
        yield* put(b, "/w/b", megabytes(4));
        expect(yield* a.get("/w/a", "text")).toBeNull();
        expect(yield* c.get("/w/c", "text")).not.toBeNull();
        expect(yield* b.get("/w/b", "text")).not.toBeNull();
      }),
  );

  it.effect("answers, with nothing kept, when the device cannot store copies", () =>
    Effect.gen(function* () {
      const { store, sql } = yield* device();
      yield* sql.unsafe("DROP TABLE device_copy_rows");
      yield* sql.unsafe("DROP TABLE device_copies");
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a", megabytes(1));
      expect(yield* copies.get("/w/a", "text")).toBeNull();
      yield* copies.delete("/w/a", yield* copies.begin);
    }),
  );

  it.effect("treats a copy whose rows are not all there as absent", () =>
    Effect.gen(function* () {
      const { store, sql } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a", megabytes(3));
      yield* sql.unsafe("DELETE FROM device_copy_rows WHERE n = 1");
      expect(yield* copies.get("/w/a", "text")).toBeNull();
    }),
  );
  it.effect(
    "orders the reads of a plugin's key whichever Copies of the plugin put and delete",
    () =>
      Effect.gen(function* () {
        const { store } = yield* device();
        const [putting, deleting] = [store.of("acme/a-ui"), store.of("acme/a-ui")];
        const began = yield* putting.begin;
        yield* deleting.delete("/w/a.txt", yield* deleting.begin);
        yield* putting.put("/w/a.txt", "text", { meta: "m", data: megabytes(1), began });
        expect(yield* putting.get("/w/a.txt", "text")).toBeNull();
      }),
  );

  it.effect(
    "counts the other parts of a key against the limit, and keeps the key that is written",
    () =>
      Effect.gen(function* () {
        const { store, bytes } = yield* device();
        const copies = store.of("acme/a-ui");
        yield* put(copies, "/w/x", megabytes(4), "file");
        yield* put(copies, "/w/y", megabytes(4));
        yield* put(copies, "/w/x", megabytes(4), "text");
        expect(yield* copies.get("/w/y", "text")).toBeNull();
        expect(yield* copies.get("/w/x", "file")).not.toBeNull();
        expect(yield* copies.get("/w/x", "text")).not.toBeNull();
        expect(yield* bytes).toBeLessThanOrEqual(10 * MB);

        yield* put(copies, "/w/x", megabytes(8), "bytes");
        expect(yield* bytes).toBeLessThanOrEqual(10 * MB);
        expect(yield* copies.get("/w/x", "bytes")).not.toBeNull();
      }),
  );

  it.effect("leaves a copy put after the delete's number, whichever runs first", () =>
    Effect.gen(function* () {
      const { store } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a.txt", megabytes(1), "file");
      const taken = yield* copies.begin;
      yield* put(copies, "/w/a.txt", megabytes(1), "text");
      yield* copies.delete("/w/a.txt", taken);
      expect(yield* copies.get("/w/a.txt", "text")).not.toBeNull();
      expect(yield* copies.get("/w/a.txt", "file")).toBeNull();
    }),
  );

  it.effect("never gives the id of a deleted copy to another", () =>
    Effect.gen(function* () {
      const { store, sql } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* put(copies, "/w/a", Uint8Array.of(1, 2, 3));
      const [old] = yield* sql.unsafe<{ readonly id: number }>("SELECT id FROM device_copies");
      yield* copies.delete("/w/a", yield* copies.begin);
      yield* put(copies, "/w/b", Uint8Array.of(7, 8, 9));
      const [next] = yield* sql.unsafe<{ readonly id: number }>("SELECT id FROM device_copies");
      expect(next?.id).not.toBe(old?.id);
    }),
  );
});
