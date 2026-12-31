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
  firstBatch,
  isDeleted,
  makePico,
  note,
  openWindow,
  quiet,
  s2,
  seenBefore,
  until,
  withSessions,
} from "../../../test/entries.ts";

const seqsOf = (entries: ReadonlyArray<Entry> | undefined) => entries?.map(({ seq }) => seq);
const upTo = (last: number, first = 1) =>
  Array.from({ length: last - first + 1 }, (_, n) => first + n);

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
