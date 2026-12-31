import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { s1, s1Stored } from "@usepico/conversation-ui/testing";
import { Entry, SessionId } from "@usepico/transcript/api";
import { deviceEntries } from "@usepico/ui-page/device-entries";
import { deviceDbAt } from "@usepico/ui-page/testing";

const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

const entry = (seq: number, session: SessionId = s1, data: Schema.Json = { seq }): Entry =>
  Schema.decodeSync(Entry)({ seq, session, at: seq, kind: "acme/note", key: null, data });

const opened = Effect.gen(function* () {
  const sql = Context.get(yield* Layer.build(deviceDbAt()), SqlClient.SqlClient);
  return {
    sql,
    tableOf: (pico: string) =>
      deviceEntries(pico).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  };
});

const queriesOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    yield* Effect.withTracer(effect, tracer);
    return spans.flatMap((span) => {
      const text = span.attributes.get("db.query.text");
      return typeof text === "string" ? [text] : [];
    });
  });

describe("the entries on the device", () => {
  it.effect("come back in seq order as they were stored, those of one session alone", () =>
    Effect.gen(function* () {
      const { tableOf } = yield* opened;
      const table = yield* tableOf("a/");
      const odd: Entry = {
        ...entry(20, s1, { nul: "\0", lone: "\ud800", big: 1e300, list: [null, true, "é"] }),
        key: "k",
      };
      const id = yield* table.hold(s1, s1Stored);
      const other = yield* table.hold(s2, [entry(18, s2)]);
      yield* table.append(id, [odd]);
      expect(yield* table.all(id)).toStrictEqual([...s1Stored, odd]);
      expect(yield* table.all(other)).toStrictEqual([entry(18, s2)]);
      expect(yield* table.find(s1)).toStrictEqual({ id, last: 20 });
      expect(yield* table.latest(id, "input")).toStrictEqual(s1Stored[11]);
      expect(yield* table.latest(id, "acme/none")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("are replaced by details and never by the outline", () =>
    Effect.gen(function* () {
      const { tableOf } = yield* opened;
      const table = yield* tableOf("a/");
      const id = yield* table.hold(s1, [entry(1, s1, "slim"), entry(2, s1, "slim")]);
      yield* table.fill(id, [entry(1, s1, "full"), entry(3, s1, "never held")]);
      yield* table.append(id, [entry(1, s1, "slim"), entry(2, s1, "slim"), entry(4)]);
      expect(yield* table.all(id)).toStrictEqual([
        entry(1, s1, "full"),
        entry(2, s1, "slim"),
        entry(4),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("of one array are stored all or none, with their session's row", () =>
    Effect.gen(function* () {
      const { sql, tableOf } = yield* opened;
      const table = yield* tableOf("a/");
      yield* sql`
        CREATE TRIGGER full BEFORE INSERT ON device_entries WHEN new.seq IN (3, 6)
        BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
      `;
      expect(
        Exit.isFailure(
          yield* Effect.exit(
            table.hold(
              s2,
              [1, 2, 3].map((n) => entry(n, s2)),
            ),
          ),
        ),
      ).toBe(true);
      expect(yield* table.find(s2)).toBeNull();
      const id = yield* table.hold(s1, [entry(1), entry(2)]);
      expect(
        Exit.isFailure(yield* Effect.exit(table.append(id, [entry(4), entry(5), entry(6)]))),
      ).toBe(true);
      expect(yield* table.find(s1)).toStrictEqual({ id, last: 2 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are not written by a late array or details answer once their session is forgotten, also when the session is held anew",
    () =>
      Effect.gen(function* () {
        const { sql, tableOf } = yield* opened;
        const table = yield* tableOf("a/");
        const old = yield* table.hold(s1, [entry(1)]);
        yield* table.forget([s1], [s1]);
        yield* table.append(old, [entry(2)]);
        yield* table.fill(old, [entry(1, s1, "full")]);
        expect(yield* sql`SELECT * FROM device_entries`).toStrictEqual([]);
        expect(yield* table.sessions).toStrictEqual([]);

        const anew = yield* table.hold(s1, [entry(3)]);
        yield* table.append(old, [entry(4)]);
        expect(yield* table.all(anew)).toStrictEqual([entry(3)]);
        expect(yield* sql`SELECT seq FROM device_entries`).toStrictEqual([{ seq: 3 }]);
      }).pipe(Effect.scoped),
  );

  it.effect("are removed without a mark for a session that is not among those marked", () =>
    Effect.gen(function* () {
      const { tableOf } = yield* opened;
      const table = yield* tableOf("a/");
      yield* table.hold(s1, [entry(1)]);
      yield* table.hold(s2, [entry(2, s2)]);
      yield* table.forget([s1, s2], [s2]);
      expect(yield* table.sessions).toStrictEqual([]);
      expect([yield* table.deleted(s1), yield* table.deleted(s2)]).toStrictEqual([false, true]);
    }).pipe(Effect.scoped),
  );

  it.effect("are kept apart for each pico, also when both hold a session of the same id", () =>
    Effect.gen(function* () {
      const { tableOf } = yield* opened;
      const [a, b] = [yield* tableOf("a/"), yield* tableOf("b/")];
      const inA = yield* a.hold(s1, [entry(1)]);
      yield* b.hold(s1, [entry(7)]);
      yield* b.hold(s2, [entry(8, s2)]);
      expect(yield* a.sessions).toStrictEqual([s1]);
      expect(yield* a.find(s2)).toBeNull();
      yield* b.forget([s1, s2], [s1, s2]);
      expect(yield* b.sessions).toStrictEqual([]);
      expect(yield* a.all(inA)).toStrictEqual([entry(1)]);
      expect([yield* a.deleted(s1), yield* b.deleted(s1), yield* b.deleted(s2)]).toStrictEqual([
        false,
        true,
        true,
      ]);
      yield* a.forget([s1], [s1]);
      expect(yield* a.deleted(s1)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are found by an index: the newest of a kind on session, kind and seq, and a session's on session and seq",
    () =>
      Effect.gen(function* () {
        const { sql, tableOf } = yield* opened;
        const table = yield* tableOf("a/");
        const id = yield* table.hold(
          s1,
          Array.from({ length: 10_000 }, (_, n) => entry(n + 1)),
        );
        const planOf = (read: Effect.Effect<unknown, unknown>) =>
          Effect.gen(function* () {
            const [text] = yield* queriesOf(read);
            const plan = yield* sql.unsafe<{ readonly detail: string }>(
              `EXPLAIN QUERY PLAN ${text}`,
            );
            return plan
              .map(({ detail }) => detail)
              .filter((each) => !/device_sessions/u.test(each));
          });
        expect(yield* planOf(table.latest(id, "acme/note"))).toStrictEqual([
          "SEARCH device_entries USING INDEX device_entries_kind (held=? AND kind=?)",
        ]);
        expect(yield* planOf(table.all(id))).toStrictEqual([
          "SEARCH device_entries USING INDEX sqlite_autoindex_device_entries_1 (held=?)",
        ]);
      }).pipe(Effect.scoped),
  );
});
