import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { tempDir } from "@usepico/kernel/testing";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";
import { type Entry, Seq } from "@usepico/transcript/api";
import { EntriesFailed } from "@usepico/ui/client";
import { deviceDbAt } from "@usepico/ui-page/testing";
import {
  makePico,
  note,
  openWindow,
  quiet,
  s2,
  until,
  withSessions,
} from "../../../test/entries.ts";

const [five, fifteen] = [Seq.make(5), Seq.make(15)];
const full = { 5: s1Entries[4]?.data, 15: s1Entries[14]?.data };
const slim = { 5: { call: "c1", failed: false }, 15: { call: "c3", failed: false } };

const dataOf = (entries: ReadonlyArray<Entry> | undefined, seq: number) =>
  entries?.find((entry) => entry.seq === seq)?.data;

const notHeld = { _tag: "Failed", message: "the session no longer holds these entries" };
const isDeleted = [Exit.fail(EntriesFailed.Deleted())];

const started = Effect.gen(function* () {
  const pico = yield* makePico;
  const server = yield* pico.start;
  yield* withSessions(pico, s1);
  return { pico, server };
});

describe("a load that pico/server answers before the outline", () => {
  it.effect(
    "stays loading until the outline has brought every one of the entries, and then they are held in full, for each reader and the next window",
    () =>
      Effect.gen(function* () {
        const { pico, server } = yield* started;
        const file = `${yield* tempDir}/device.db`;
        const window = yield* openWindow(pico, file);
        yield* window.linked("Connected");
        yield* window.gates.outline.close;
        const one = yield* window.read(window.entries.of(s1));
        const newest = yield* window.read(window.entries.latest(s1, "tool-result"));
        const loading = yield* window.read(window.entries.load(s1, [five, fifteen]));
        yield* until("the answer", () => window.answered("details") === 1);
        yield* quiet;
        expect(loading).toMatchObject({ seen: [{ _tag: "Loading" }], ended: [] });
        expect(one.seen).toStrictEqual([]);
        expect(newest.seen).toStrictEqual([null]);

        yield* window.gates.outline.open;
        yield* until("the content", () => loading.ended.length > 0);
        yield* quiet;
        expect(loading.seen).toStrictEqual([{ _tag: "Loading" }, null]);
        expect(one.seen.every((entries) => entries.length === s1Entries.length)).toBe(true);
        expect(newest.seen.at(-1)?.data).toStrictEqual(full[15]);
        const later = yield* window.read(window.entries.of(s1));
        yield* until("a later reader", () => later.seen.length > 0);

        yield* window.gates.outline.close;
        yield* pico.write(s1, note("newer"));
        const newer = yield* window.read(window.entries.load(s1, [five, Seq.make(19)]));
        yield* until("the second answer", () => window.answered("details") === 2);
        yield* quiet;
        expect(newer.ended).toStrictEqual([]);
        yield* window.gates.outline.open;
        yield* until("the newer content", () => newer.ended.length > 0);
        expect(newer.seen.at(-1)).toBeNull();
        yield* window.close;
        yield* server.stop;
        const next = yield* openWindow(pico, file);
        const again = yield* next.read(next.entries.of(s1));
        yield* until("the next window", () => again.seen.length > 0);
        for (const entries of [one.seen.at(-1), later.seen[0], again.seen[0]]) {
          expect(dataOf(entries, 5)).toStrictEqual(full[5]);
          expect(dataOf(entries, 15)).toStrictEqual(full[15]);
        }
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "fails when the session is deleted before the outline came, whether the answer came before or after the delete, and no reader gets an entry",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* started;
        const window = yield* openWindow(pico, `${yield* tempDir}/device.db`);
        yield* window.linked("Connected");
        yield* window.gates.outline.close;
        const readers = [
          yield* window.read(window.entries.of(s1)),
          yield* window.read(window.entries.of(s2)),
        ];
        const newest = [
          yield* window.read(window.entries.latest(s1, "model")),
          yield* window.read(window.entries.latest(s2, "acme/note")),
        ];
        const before = yield* window.read(window.entries.load(s1, [five]));
        yield* until("the first answer", () => window.answered("details") === 1);
        yield* window.gates.details.close;
        const after = yield* window.read(window.entries.load(s2, [Seq.make(18)]));
        yield* until("the second answer", () => window.answered("details") === 2);
        yield* quiet;

        yield* pico.remove(s1);
        yield* pico.remove(s2);
        yield* until("the ends", () => readers.every(({ ended }) => ended.length > 0));
        yield* window.gates.details.open;
        yield* until("the loads", () => [before, after].every(({ ended }) => ended.length > 0));
        yield* window.gates.outline.open;
        yield* quiet;
        for (const load of [before, after])
          expect(load.seen).toStrictEqual([{ _tag: "Loading" }, notHeld]);
        for (const reader of readers) expect(reader).toMatchObject({ seen: [], ended: isDeleted });
        for (const reader of newest)
          expect(reader).toMatchObject({ seen: [null], ended: [Exit.void] });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "fails with the outline's reason when the outline fails, and one on the next connection waits for its outline",
    () =>
      Effect.gen(function* () {
        const { pico, server } = yield* started;
        const window = yield* openWindow(pico, `${yield* tempDir}/device.db`);
        yield* window.linked("Connected");
        window.garbleOutlines(true);
        // Keeps the session open after its other readers end.
        yield* window.read(window.entries.latest(s1, "model"));
        const failing = yield* window.read(window.entries.load(s1, [five]));
        yield* until("the failure", () => failing.ended.length > 0);
        expect(failing.seen).toStrictEqual([
          { _tag: "Loading" },
          {
            _tag: "Failed",
            message: expect.stringMatching(
              /^invalid output from pico\/conversation-ui\/outline: /u,
            ),
          },
        ]);

        window.garbleOutlines(false);
        yield* window.gates.outline.close;
        yield* server.stop;
        yield* window.reconnect(pico.start);
        yield* until("the new outline", () => window.asked("outline").length === 2);
        const one = yield* window.read(window.entries.of(s1));
        const loading = yield* window.read(window.entries.load(s1, [five]));
        yield* until("the answer", () => window.answered("details") === 2);
        yield* quiet;
        expect([...one.ended, ...loading.ended]).toStrictEqual([]);
        yield* window.gates.outline.open;
        yield* until("the content", () => loading.ended.length > 0);
        expect(loading.seen.at(-1)).toBeNull();
        expect(dataOf(one.seen.at(-1), 5)).toStrictEqual(full[5]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a load", () => {
  it.effect("asks once for a seq named twice, and ends as loaded", () =>
    Effect.gen(function* () {
      const { pico } = yield* started;
      const window = yield* openWindow(pico, `${yield* tempDir}/device.db`);
      const one = yield* window.read(window.entries.of(s1));
      yield* until("S1", () => one.seen.length > 0);
      const loading = yield* window.read(window.entries.load(s1, [five, five]));
      yield* until("the content", () => loading.ended.length > 0);
      expect(loading.seen.at(-1)).toBeNull();
      expect(window.asked("details")).toStrictEqual([{ session: s1, seqs: [5] }]);
      expect(dataOf(one.seen.at(-1), 5)).toStrictEqual(full[5]);
    }).pipe(Effect.scoped),
  );
});

describe("a device database that can no longer be read", () => {
  it.effect(
    "leaves the entries its readers have in full, gives a later reader the outline's until they are loaded again, and ends a load only once its entries are held",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* started;
        const database = yield* Layer.build(deviceDbAt());
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        const newest = yield* window.read(window.entries.latest(s1, "tool-result"));
        yield* until("S1", () => one.seen.length > 0);
        const first = yield* window.read(window.entries.load(s1, [fifteen]));
        yield* until("the content", () => first.ended.length > 0);
        yield* until("the newest", () => newest.seen.length === 3);

        yield* Context.get(database, SqlClient.SqlClient)`DROP TABLE device_entries`;
        yield* window.gates.outline.close;
        const second = yield* window.read(window.entries.load(s1, [five]));
        yield* until("the outline again", () => window.received("outline").length === 2);
        yield* quiet;
        expect(second.ended).toStrictEqual([]);
        yield* window.gates.outline.open;
        yield* until("the second content", () => second.ended.length > 0);
        expect(second.seen.at(-1)).toBeNull();
        yield* pico.write(s1, note("last"));
        yield* until("the note", () => dataOf(one.seen.at(-1), 19) === "last");
        expect(dataOf(one.seen.at(-1), 5)).toStrictEqual(full[5]);
        expect(dataOf(one.seen.at(-1), 15)).toStrictEqual(full[15]);
        expect(newest.seen.map((entry) => entry?.data)).toStrictEqual([
          undefined,
          slim[15],
          full[15],
        ]);

        const later = yield* window.read(window.entries.of(s1));
        yield* until("a later reader", () => later.seen.length > 0);
        expect(dataOf(later.seen[0], 5)).toStrictEqual(full[5]);
        expect(dataOf(later.seen[0], 15)).toStrictEqual(slim[15]);
        const again = yield* window.read(window.entries.load(s1, [fifteen]));
        yield* until("the content again", () => again.ended.length > 0);
        expect(dataOf(later.seen.at(-1), 15)).toStrictEqual(full[15]);
      }).pipe(Effect.scoped),
    30_000,
  );
});
