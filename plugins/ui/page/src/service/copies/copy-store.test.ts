import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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
    return { sql, store, count: Effect.map(rows, ([row]) => row?.n ?? 0), bytes };
  });

const put = (
  copy: Context.Service.Shape<typeof Copies>,
  key: string,
  data: Uint8Array,
  part = "text",
  readAt = 1,
) => copy.put(key, part, { meta: `meta of ${key}`, data, readAt });

describe("the copies of a device", () => {
  it.effect(
    "keeps bytes with their meta under a key and a part, and answers null for another",
    () =>
      Effect.gen(function* () {
        const { store } = yield* device();
        const copies = store.of("acme/a-ui");
        const data = new Uint8Array(2.5 * MB).fill(7);
        for (const at of [0, MB, 2 * MB, data.length - 1]) data[at] = at % 251;
        yield* copies.put("/w/a.txt", "text", { meta: "m1", data, readAt: 1 });
        yield* copies.put("/w/a.txt", "bytes", { meta: "m2", data: Uint8Array.of(1), readAt: 1 });
        expect(yield* copies.get("/w/a.txt", "text")).toStrictEqual({ meta: "m1", data });
        expect((yield* copies.get("/w/a.txt", "bytes"))?.meta).toBe("m2");
        expect(yield* copies.get("/w/a.txt", "other")).toBeNull();
        expect(yield* copies.get("/w/b.txt", "text")).toBeNull();
        yield* copies.put("/w/empty", "text", { meta: "e", data: new Uint8Array(), readAt: 1 });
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
      yield* put(copies, "/w/a.txt", megabytes(1, 2), "text", 2);
      expect((yield* copies.get("/w/a.txt", "text"))?.data).toStrictEqual(megabytes(1, 2));
      expect(yield* count).toBe(1);
      expect(yield* bytes).toBe(MB);
    }),
  );

  it.effect("keeps a copy that was read later when an older read arrives after it", () =>
    Effect.gen(function* () {
      const { store } = yield* device();
      const copies = store.of("acme/a-ui");
      yield* copies.put("/w/a.txt", "text", { meta: "new", data: Uint8Array.of(2), readAt: 20 });
      yield* copies.put("/w/a.txt", "text", { meta: "old", data: Uint8Array.of(1), readAt: 10 });
      expect(yield* copies.get("/w/a.txt", "text")).toStrictEqual({
        meta: "new",
        data: Uint8Array.of(2),
      });
    }),
  );

  it.effect(
    "removes the copy used longest ago when the total passes the limit, and never holds more than the limit after a write",
    () =>
      Effect.gen(function* () {
        const { store, bytes } = yield* device();
        const copies = store.of("acme/a-ui");
        for (const name of ["a", "b", "c"]) yield* put(copies, `/w/${name}`, megabytes(3));
        expect(yield* copies.get("/w/a", "text")).not.toBeNull();
        yield* put(copies, "/w/d", megabytes(3));
        expect(yield* copies.get("/w/b", "text")).toBeNull();
        for (const name of ["a", "c", "d"])
          expect(yield* copies.get(`/w/${name}`, "text")).not.toBeNull();
        expect(yield* bytes).toBe(9 * MB);

        yield* put(copies, "/w/e", megabytes(4));
        expect(yield* bytes).toBeLessThanOrEqual(10 * MB);
        expect(yield* copies.get("/w/e", "text")).not.toBeNull();
      }),
  );

  it.effect(
    "does not keep a copy larger than the limit, pushes nothing out for it and drops the old one",
    () =>
      Effect.gen(function* () {
        const { store, count } = yield* device();
        const copies = store.of("acme/a-ui");
        yield* put(copies, "/w/a", megabytes(3));
        yield* put(copies, "/w/big", megabytes(1));
        yield* put(copies, "/w/big", megabytes(11), "text", 2);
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
      yield* copies.delete("/w/a");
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
        yield* b.delete("/w/x");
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
      yield* copies.delete("/w/a");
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
});
