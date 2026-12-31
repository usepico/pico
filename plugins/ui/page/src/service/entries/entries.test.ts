import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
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

const seqsOf = (entries: ReadonlyArray<Entry> | undefined) => entries?.map(({ seq }) => seq);
const upTo = (last: number, first = 1) =>
  Array.from({ length: last - first + 1 }, (_, n) => first + n);
const dataOf = (entries: ReadonlyArray<Entry> | undefined, seq: number) =>
  entries?.find((entry) => entry.seq === seq)?.data;

const isDeleted = [Exit.fail(EntriesFailed.Deleted())];

const firstBatch = [Seq.make(4), Seq.make(5), Seq.make(6), Seq.make(7)] as const;

// A device that has S1, with its first batch in full, and S2, both opened once in a window since
// closed, and the pico they come from, still running.
const seenBefore = Effect.gen(function* () {
  const pico = yield* makePico;
  const server = yield* pico.start;
  yield* withSessions(pico, s1);
  const file = `${yield* tempDir}/device.db`;
  const window = yield* openWindow(pico, file);
  const one = yield* window.read(window.entries.of(s1));
  const two = yield* window.read(window.entries.of(s2));
  yield* until("both sessions", () => one.seen.length > 0 && two.seen.length > 0);
  const loading = yield* window.read(window.entries.load(s1, firstBatch));
  yield* until("the first batch", () => loading.ended.length > 0);
  yield* window.close;
  return { pico, server, file };
});

describe("the entries of a session in the window", () => {
  it.effect(
    "are all there, with their keys, in a window that starts without pico/server, in full where they were loaded and as the outline sent them elsewhere, and only the new ones cross the connection once it is back",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        yield* server.stop;
        const window = yield* openWindow(pico, file);
        const one = yield* window.read(window.entries.of(s1));
        const two = yield* window.read(window.entries.of(s2));
        yield* until("both sessions", () => one.seen.length > 0 && two.seen.length > 0);
        const [held] = one.seen;
        expect(seqsOf(held)).toStrictEqual(upTo(17));
        expect(dataOf(held, 5)).toStrictEqual(s1Entries[4]?.data);
        expect(dataOf(held, 15)).toStrictEqual({ call: "c3", failed: false });
        expect(held?.[1]).toMatchObject({ kind: "input", key: s1Entries[1]?.key });
        const input = yield* window.read(window.entries.latest(s1, "input"));
        yield* until("the newest input", () => input.seen.length > 0);
        expect(input.seen[0]).toMatchObject({ seq: 12, key: s1Entries[11]?.key });
        expect(seqsOf(two.seen[0])).toStrictEqual([18]);
        expect(window.asked("outline")).toStrictEqual([]);

        yield* window.reconnect(
          Effect.andThen(pico.start, pico.write(s1, note("new 1"), note("new 2"))),
        );
        yield* until("the new entries", () => seqsOf(one.seen.at(-1))?.at(-1) === 20);
        expect(seqsOf(one.seen.at(-1))).toStrictEqual([...upTo(17), 19, 20]);
        expect(dataOf(one.seen.at(-1), 5)).toStrictEqual(s1Entries[4]?.data);
        expect(window.asked("outline")).toContainEqual({ session: s1, after: 17 });
        yield* until("S2's answer", () => window.received("outline").length >= 2);
        const crossed = window.received("outline").flat();
        expect(
          seqsOf(yield* Schema.decodeUnknownEffect(Schema.Array(Entry))(crossed)),
        ).toStrictEqual([19, 20]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "are loaded in full for the seqs asked for alone, also when pico/server is away at first, and stay so in the next window",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        yield* server.stop;
        const window = yield* openWindow(pico, file);
        const one = yield* window.read(window.entries.of(s1));
        yield* window.linked("Disconnected");
        const loading = yield* window.read(window.entries.load(s1, [Seq.make(14), Seq.make(15)]));
        yield* until("Offline", () => loading.seen.at(-1)?._tag === "Offline");
        yield* quiet;
        expect(loading.ended).toStrictEqual([]);
        yield* window.reconnect(pico.start);
        yield* until("the content", () => loading.ended.length > 0);
        expect(loading.seen.slice(-2)).toStrictEqual([{ _tag: "Loading" }, null]);
        yield* until(
          "the full entries",
          () =>
            dataOf(one.seen.at(-1), 15) !== undefined &&
            JSON.stringify(dataOf(one.seen.at(-1), 15)).includes("OUT-15"),
        );
        expect(window.asked("details")).toStrictEqual([{ session: s1, seqs: [14, 15] }]);
        yield* window.close;

        const next = yield* openWindow(pico, file);
        const again = yield* next.read(next.entries.of(s1));
        yield* until("S1", () => again.seen.length > 0);
        expect(dataOf(again.seen[0], 15)).toStrictEqual(s1Entries[14]?.data);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("say why a load failed when the session holds none of the entries, and end", () =>
    Effect.gen(function* () {
      const { pico, file } = yield* seenBefore;
      const window = yield* openWindow(pico, file);
      yield* window.linked("Connected");
      const loading = yield* window.read(window.entries.load(s1, [Seq.make(999)]));
      yield* until("the end", () => loading.ended.length > 0);
      expect(loading.seen.at(-1)).toStrictEqual({
        _tag: "Failed",
        message: "the session no longer holds these entries",
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are an empty array once the outline of a session without entries came, also in the next window",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        const server = yield* pico.start;
        yield* pico.create(s1);
        const file = `${yield* tempDir}/device.db`;
        const window = yield* openWindow(pico, file);
        const one = yield* window.read(window.entries.of(s1));
        yield* until("an answer", () => one.seen.length > 0);
        expect(one.seen).toStrictEqual([[]]);
        yield* window.close;
        yield* server.stop;
        const next = yield* openWindow(pico, file);
        const again = yield* next.read(next.entries.of(s1));
        const never = yield* next.read(next.entries.of(s2));
        yield* until("the device's answer", () => again.seen.length > 0);
        expect(again.seen).toStrictEqual([[]]);
        yield* quiet;
        expect(never.seen).toStrictEqual([]);
        expect(never.ended).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("an outline that fails", () => {
  it.effect(
    "leaves what the device holds on show, ends a reader of a session it does not hold with the reason, also one that comes later, and starts again on the next connection",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
        yield* pico.create(s3);
        yield* pico.write(s1, note("missed"));
        yield* server.stop;
        const bare = yield* pico.startWithoutConversationUi;
        const window = yield* openWindow(pico, file);
        const one = yield* window.read(window.entries.of(s1));
        const three = yield* window.read(window.entries.of(s3));
        const newest = yield* window.read(window.entries.latest(s3, "acme/note"));
        yield* until("the failure", () => three.ended.length > 0);
        const later = yield* window.read(window.entries.of(s3));
        yield* until("the failure again", () => later.ended.length > 0);
        const why =
          "action pico/conversation-ui/outline not found: no plugin that is on defines it";
        const failed = [Exit.fail(EntriesFailed.Failed({ message: why }))];
        expect(three.ended).toStrictEqual(failed);
        expect(later.ended).toStrictEqual(failed);
        expect(newest).toMatchObject({ seen: [null], ended: [] });
        expect(one.ended).toStrictEqual([]);
        expect(one.seen.map(seqsOf)).toStrictEqual([upTo(17)]);

        yield* bare.stop;
        yield* window.reconnect(pico.start);
        yield* until("what was missed", () => dataOf(one.seen.at(-1), 19) === "missed");
        yield* pico.write(s3, note("first"));
        yield* until("S3's note", () => newest.seen.at(-1)?.data === "first");
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a deleted session", () => {
  it.effect(
    "leaves the device when it was deleted while the window was closed and pico/server restarted, and no other session does",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        yield* pico.remove(s1);
        yield* server.stop;
        yield* pico.start;
        const window = yield* openWindow(pico, file);
        yield* until("gone", () => window.received("gone").length > 0);
        expect(window.received("gone")).toStrictEqual([[s1]]);
        yield* quiet;
        yield* window.close;

        const offline = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const one = yield* offline.read(offline.entries.of(s1));
        const two = yield* offline.read(offline.entries.of(s2));
        yield* until("S2", () => two.seen.length > 0);
        yield* quiet;
        expect(one).toMatchObject({ seen: [], ended: isDeleted });
        expect(two.ended).toStrictEqual([]);
        expect(seqsOf(two.seen[0])).toStrictEqual([18]);
        expect(offline.asked("outline")).toStrictEqual([]);
        yield* offline.close;

        const connected = yield* openWindow(pico, file);
        yield* connected.linked("Connected");
        const again = yield* connected.read(connected.entries.of(s1));
        yield* until("the end", () => again.ended.length > 0);
        yield* quiet;
        expect(again.ended).toStrictEqual(isDeleted);
        expect(connected.asked("outline")).toStrictEqual([]);
        expect(connected.asked("gone")).toStrictEqual([{ sessions: [s2] }]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "ends its readers as deleted, and leaves the device, when it goes while the window is connected, also when it was opened after the window connected, and when it was gone before it was opened",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const file = `${yield* tempDir}/device.db`;
        const window = yield* openWindow(pico, file);
        yield* window.linked("Connected");
        const one = yield* window.read(window.entries.of(s1));
        const two = yield* window.read(window.entries.of(s2));
        const latest = yield* window.read(window.entries.latest(s1, "model"));
        yield* until(
          "both sessions",
          () => one.seen.length > 0 && two.seen.length > 0 && latest.seen.at(-1) !== null,
        );
        yield* pico.remove(s1);
        yield* until("the end", () => one.ended.length > 0 && latest.ended.length > 0);
        expect(one.ended).toStrictEqual(isDeleted);
        expect(latest.seen.at(-1)).toBeNull();
        expect(latest.ended).toStrictEqual([Exit.void]);
        expect(two.ended).toStrictEqual([]);

        const again = yield* window.read(window.entries.of(s1));
        yield* until("the end again", () => again.ended.length > 0);
        expect(again).toMatchObject({ seen: [], ended: isDeleted });
        yield* quiet;
        yield* window.close;

        const offline = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const held = yield* offline.read(offline.entries.of(s1));
        yield* until("the end", () => held.ended.length > 0);
        expect(held).toMatchObject({ seen: [], ended: isDeleted });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "stays on the device for another pico that has it, also when the pico of another key deleted its own",
    () =>
      Effect.gen(function* () {
        const { file } = yield* seenBefore;
        const other = yield* makePico;
        yield* other.start;
        yield* other.create(s1);
        yield* other.write(s1, note("in b"));
        const b = yield* openWindow(other, file, "b/");
        const held = yield* b.read(b.entries.of(s1));
        yield* until("b's S1", () => held.seen.length > 0);
        yield* other.remove(s1);
        yield* until("b's end", () => held.ended.length > 0);
        expect(held.ended).toStrictEqual(isDeleted);
        yield* quiet;
        yield* b.close;
        const a = yield* openWindow({ serverDir: "/nonexistent" }, file, "a/");
        const one = yield* a.read(a.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        expect(seqsOf(one.seen[0])).toStrictEqual(upTo(17));
        expect(one.ended).toStrictEqual([]);
        const again = yield* openWindow({ serverDir: "/nonexistent" }, file, "b/");
        const gone = yield* again.read(again.entries.of(s1));
        yield* until("b's end", () => gone.ended.length > 0);
        expect(gone.ended).toStrictEqual(isDeleted);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is not kept as deleted when pico never had the session, so a window shows it once pico has it",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        const file = `${yield* tempDir}/device.db`;
        const window = yield* openWindow(pico, file);
        const before = yield* window.read(window.entries.of(s1));
        yield* until("the end", () => before.ended.length > 0);
        yield* until("the question", () => window.asked("pico/transcript/was-deleted").length > 0);
        yield* quiet;
        expect(window.asked("pico/transcript/was-deleted")).toStrictEqual([{ session: s1 }]);
        yield* window.close;

        yield* pico.create(s1);
        yield* pico.write(s1, note("later"));
        const next = yield* openWindow(pico, file);
        const after = yield* next.read(next.entries.of(s1));
        yield* until("the session", () => after.seen.length > 0);
        yield* quiet;
        expect(after.seen.at(-1)?.map(({ data }) => data)).toContain("later");
        expect(after.ended).toStrictEqual([]);
        yield* next.close;

        const offline = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const held = yield* offline.read(offline.entries.of(s1));
        yield* until("the stored session", () => held.seen.length > 0);
        yield* quiet;
        expect(held.ended).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "stays on the device, unmarked, when the connection ends before pico says whether it was deleted, and is removed and marked on the next connection",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        yield* pico.remove(s1);
        yield* server.stop;
        const running = yield* pico.start;
        const window = yield* openWindow(pico, file);
        window.gates.wasDeleted.closeUnsafe();
        yield* until("the question", () => window.asked("pico/transcript/was-deleted").length > 0);
        yield* running.stop;
        yield* window.linked("Disconnected");
        window.gates.wasDeleted.openUnsafe();
        yield* quiet;
        yield* window.close;

        const offline = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const one = yield* offline.read(offline.entries.of(s1));
        yield* until("the stored session", () => one.seen.length > 0);
        yield* quiet;
        expect(one.ended).toStrictEqual([]);
        yield* offline.close;

        yield* pico.start;
        const next = yield* openWindow(pico, file);
        yield* until("gone", () => next.received("gone").length > 0);
        yield* quiet;
        yield* next.close;

        const last = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const marked = yield* last.read(last.entries.of(s1));
        yield* until("the end", () => marked.ended.length > 0);
        expect(marked).toMatchObject({ seen: [], ended: isDeleted });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is not told to a reader before pico says it was deleted, and once it is the device already holds the mark and none of its rows",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const sql = Context.get(database, SqlClient.SqlClient);
        const device = Effect.gen(function* () {
          const rows = yield* sql<{
            readonly n: number;
          }>`SELECT count(*) AS n FROM device_sessions`;
          const marks = yield* sql<{
            readonly session: string;
          }>`SELECT session FROM device_deleted`;
          return { rows: rows[0]?.n, marked: marks.map(({ session }) => session) };
        });
        const first = yield* openWindow(pico, Layer.succeedContext(database));
        const stored = yield* first.read(first.entries.of(s1));
        yield* until("S1", () => stored.seen.length > 0);
        yield* first.close;
        yield* pico.remove(s1);

        const window = yield* openWindow(pico, Layer.succeedContext(database));
        window.gates.wasDeleted.closeUnsafe();
        const seenAtEnd: Array<unknown> = [];
        const one = yield* window.read(
          window.entries
            .of(s1)
            .pipe(
              Stream.ensuring(
                Effect.flatMap(Effect.orDie(device), (state) =>
                  Effect.sync(() => void seenAtEnd.push(state)),
                ),
              ),
            ),
        );
        yield* until("the question", () => window.asked("pico/transcript/was-deleted").length > 0);
        yield* quiet;
        expect(one.ended).toStrictEqual([]);
        expect(yield* device).toStrictEqual({ rows: 1, marked: [] });

        window.gates.wasDeleted.openUnsafe();
        yield* until("the end", () => one.ended.length > 0);
        expect(one.ended).toStrictEqual(isDeleted);
        expect(seenAtEnd).toStrictEqual([{ rows: 0, marked: [s1] }]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is not told, and stays on the device, when the window closes before pico says whether it was deleted, and the next window that is connected says so",
    () =>
      Effect.gen(function* () {
        const { pico, file } = yield* seenBefore;
        yield* pico.remove(s1);
        const window = yield* openWindow(pico, file);
        window.gates.wasDeleted.closeUnsafe();
        const one = yield* window.read(window.entries.of(s1));
        yield* until("the question", () => window.asked("pico/transcript/was-deleted").length > 0);
        yield* quiet;
        expect(one.ended).toStrictEqual([]);
        yield* window.close;

        const offline = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const held = yield* offline.read(offline.entries.of(s1));
        yield* until("the stored session", () => held.seen.length > 0);
        yield* quiet;
        expect(held.ended).toStrictEqual([]);
        yield* offline.close;

        const next = yield* openWindow(pico, file);
        const again = yield* next.read(next.entries.of(s1));
        yield* until("the end", () => again.ended.length > 0);
        expect(again.ended).toStrictEqual(isDeleted);
        yield* quiet;
        yield* next.close;

        const last = yield* openWindow({ serverDir: "/nonexistent" }, file);
        const marked = yield* last.read(last.entries.of(s1));
        yield* until("the end", () => marked.ended.length > 0);
        expect(marked).toMatchObject({ seen: [], ended: isDeleted });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "stays deleted when an array or a details answer on its way arrives afterwards",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        yield* window.gates.details.close;
        const loading = yield* window.read(window.entries.load(s1, firstBatch));
        yield* until("the request", () => window.asked("details").length > 0);
        yield* window.gates.outline.close;
        yield* pico.write(s1, note("on its way"));
        const two = yield* window.read(window.entries.of(s2));
        yield* until("both arrays", () => window.received("outline").length === 3);

        yield* pico.remove(s1);
        yield* pico.remove(s2);
        yield* until("the ends", () => one.ended.length > 0 && two.ended.length > 0);
        // As long as the load is read, a new reader joins the same copy.
        const later = yield* window.read(window.entries.of(s1));
        yield* window.gates.outline.open;
        yield* quiet;
        const last = yield* window.read(window.entries.of(s1));
        yield* window.gates.details.open;
        yield* until("the end of the load", () => loading.ended.length > 0);
        yield* quiet;
        for (const { ended } of [one, two, later, last]) expect(ended).toStrictEqual(isDeleted);
        expect([later.seen, last.seen]).toStrictEqual([[], []]);
        const sql = Context.get(database, SqlClient.SqlClient);
        expect(yield* sql`SELECT * FROM device_sessions`).toStrictEqual([]);
        expect(yield* sql`SELECT * FROM device_entries`).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a device database that fails", () => {
  const failingInserts = `
    CREATE TRIGGER full BEFORE INSERT ON device_entries
    BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
  `;

  it.effect(
    "in the middle of a session leaves what it stored before without a hole, while the window shows every entry",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const sql = Context.get(database, SqlClient.SqlClient);
        const stored = Effect.map(
          sql<{ readonly seq: number }>`
            SELECT seq FROM device_entries JOIN device_sessions ON id = held
            WHERE session = ${s1} ORDER BY seq
          `,
          (rows) => rows.map(({ seq }) => seq),
        );
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        yield* sql.unsafe(failingInserts);
        yield* pico.write(s1, note("not stored"));
        yield* until("entry 19", () => seqsOf(one.seen.at(-1))?.at(-1) === 19);
        yield* sql`DROP TRIGGER full`;
        yield* pico.write(s1, note("after it"));
        yield* until("entry 20", () => seqsOf(one.seen.at(-1))?.at(-1) === 20);
        expect(seqsOf(one.seen.at(-1))).toStrictEqual([...upTo(17), 19, 20]);
        expect(yield* stored).toStrictEqual(upTo(17));
        expect(window.asked("outline")).toStrictEqual([
          { session: s1, after: 0 },
          { session: s1, after: 17 },
        ]);

        const loading = yield* window.read(window.entries.load(s1, firstBatch));
        yield* until("the content", () => loading.ended.length > 0);
        const again = yield* window.read(window.entries.of(s1));
        yield* until("a second reader's entries", () => again.seen.length > 0);
        expect(seqsOf(again.seen[0])).toStrictEqual([...upTo(17), 19, 20]);
        expect(dataOf(again.seen[0], 5)).toStrictEqual(s1Entries[4]?.data);
        yield* window.close;

        const next = yield* openWindow(pico, Layer.succeedContext(database));
        const held = yield* next.read(next.entries.of(s1));
        yield* until("the rest", () => seqsOf(held.seen.at(-1))?.at(-1) === 20);
        expect(next.asked("outline")).toStrictEqual([{ session: s1, after: 17 }]);
        expect(yield* stored).toStrictEqual([...upTo(17), 19, 20]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "at every call still lets the window show a session, load a batch and read the newest entry of a kind from pico/server",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const sql = Context.get(database, SqlClient.SqlClient);
        yield* sql`CREATE VIEW device_sessions AS SELECT 1 AS broken`;
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        expect(seqsOf(one.seen.at(-1))).toStrictEqual(upTo(17));
        const loading = yield* window.read(window.entries.load(s1, firstBatch));
        yield* until("the content", () => loading.ended.length > 0);
        expect(dataOf(one.seen.at(-1), 5)).toStrictEqual(s1Entries[4]?.data);
        const latest = yield* window.read(window.entries.latest(s1, "acme/todo"));
        yield* until("the todo", () => latest.seen.length > 0);
        expect(latest.seen[0]?.data).toStrictEqual({ items: ["a"] });
        yield* pico.remove(s1);
        yield* until("the end", () => one.ended.length > 0);
        expect(one.ended).toStrictEqual(isDeleted);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "while a session is open gives its next reader the entries from pico/server",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        yield* Context.get(database, SqlClient.SqlClient)`DROP TABLE device_entries`;
        const two = yield* window.read(window.entries.of(s1));
        yield* until("S1 again", () => two.seen.length > 0);
        yield* quiet;
        expect(seqsOf(two.seen.at(-1))).toStrictEqual(upTo(17));
        expect(seqsOf(one.seen.at(-1))).toStrictEqual(upTo(17));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "with later arrays already on their way leaves no hole in what the window shows",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        yield* pico.create(s1);
        const more = Array.from({ length: 3_499 }, (_, n) => note(n));
        yield* pico.write(s1, note("first"), ...more);
        const database = yield* Layer.build(deviceDbAt());
        const sql = Context.get(database, SqlClient.SqlClient);
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        yield* window.gates.outline.close;
        const one = yield* window.read(window.entries.of(s1));
        yield* until("the first array", () => window.received("outline").length === 1);
        yield* sql.unsafe(`
          CREATE TRIGGER once BEFORE INSERT ON device_entries WHEN NEW.seq = 1500
          BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
        `);
        // Every array waits for the database while this transaction has it.
        const busy = yield* Latch.make();
        const using = yield* Effect.forkChild(sql.withTransaction(busy.await));
        yield* quiet;
        yield* window.gates.outline.open;
        yield* until("the arrays", () => window.received("outline").length === 4);
        yield* quiet;
        yield* busy.open;
        yield* Fiber.join(using);
        yield* until("the last entry", () => seqsOf(one.seen.at(-1))?.at(-1) === 3_500);
        yield* quiet;
        const later = yield* window.read(window.entries.of(s1));
        yield* until("a later reader", () => later.seen.length > 0);
        for (const { seen } of [one, later]) expect(seqsOf(seen.at(-1))).toStrictEqual(upTo(3_500));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "to be read as the window starts still loses the sessions deleted meanwhile, on the first connection after it can be read",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* seenBefore;
        yield* pico.remove(s1);
        const database = yield* Layer.build(deviceDbAt(file));
        const sql = Context.get(database, SqlClient.SqlClient);
        yield* sql`ALTER TABLE device_sessions RENAME TO away`;
        yield* sql`CREATE VIEW device_sessions AS SELECT 1 AS broken`;
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        yield* window.linked("Connected");
        yield* quiet;
        yield* sql`DROP VIEW device_sessions`;
        yield* sql`ALTER TABLE away RENAME TO device_sessions`;
        yield* server.stop;
        yield* window.reconnect(pico.start);
        yield* until("gone", () => window.received("gone").length > 0);
        yield* quiet;
        expect(yield* sql`SELECT session FROM device_sessions`).toStrictEqual([{ session: s2 }]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "to remove a deleted session shows it as deleted all the same, also when it is opened again while pico/server is away, and removes it on the next connection",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        const server = yield* pico.start;
        yield* withSessions(pico, s1);
        const database = yield* Layer.build(deviceDbAt());
        const sql = Context.get(database, SqlClient.SqlClient);
        const sessions = Effect.map(
          sql<{ readonly session: string }>`SELECT session FROM device_sessions`,
          (rows) => rows.map(({ session }) => session),
        );
        const window = yield* openWindow(pico, Layer.succeedContext(database));
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        yield* sql.unsafe(`
          CREATE TRIGGER locked BEFORE DELETE ON device_sessions
          BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
        `);
        yield* pico.remove(s1);
        yield* until("the end", () => one.ended.length > 0);
        expect(one.ended).toStrictEqual(isDeleted);
        yield* server.stop;
        yield* window.linked("Disconnected");
        const again = yield* window.read(window.entries.of(s1));
        yield* until("the end again", () => again.ended.length > 0);
        expect(again).toMatchObject({ seen: [], ended: isDeleted });
        expect(yield* sessions).toStrictEqual([s1]);

        yield* sql`DROP TRIGGER locked`;
        yield* window.reconnect(pico.start);
        yield* until("gone again", () => window.received("gone").length > 1);
        yield* quiet;
        expect(yield* sessions).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );
});
