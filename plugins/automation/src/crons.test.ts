import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { type Line, logged } from "../test/logged.ts";
import { type Client, world } from "../test/pico.ts";

const check = "acme/ci/check";
const nightly = { expression: "0 3 * * *", payload: () => ({ repo: "pico" }) };

// A time in January 2026 in the machine's time zone, which crons count in.
const at = (day: number, hour: number, minute = 0, second = 0) =>
  DateTime.toDateUtc(
    DateTime.makeZonedUnsafe(
      { year: 2026, month: 1, day, hour, minute, second },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );
const runAt = (...due: Parameters<typeof at>) => `${check}@${at(...due).toISOString()}`;

type World = Effect.Success<ReturnType<typeof world>>;

// Runs a script on January 5 at 10:00.
const scenario = (
  script: (
    scenario: Pick<World, "quiet" | "sql"> & {
      readonly jumpTo: (...to: Parameters<typeof at>) => Effect.Effect<void>;
      readonly pico: World["pico"];
    },
  ) => Effect.Effect<void, never, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const { moveTo, quiet, sql, pico } = yield* world(at(5, 10).getTime());
    yield* script({
      quiet,
      sql,
      jumpTo: (...to) => moveTo(at(...to).getTime()),
      pico,
    });
  }).pipe(Effect.scoped);

const runs = ({ list }: Client) =>
  Effect.map(list({ automation: check }), (all) => all.map(({ id }) => id).toReversed());

describe("a cron", () => {
  it.effect(
    "runs its automation once at each due time after it was registered, and not again after a restart in that minute",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const client = yield* pico({ crons: [nightly] });
            yield* quiet;
            expect(yield* runs(client)).toEqual([]);
            yield* jumpTo(6, 2, 59);
            yield* quiet;
            expect(yield* runs(client)).toEqual([]);
            yield* jumpTo(6, 3);
            yield* quiet;
            expect(yield* runs(client)).toEqual([runAt(6, 3)]);
            const succeeded = { status: "succeeded", payload: { repo: "pico" } };
            expect(yield* client.ended(runAt(6, 3))).toMatchObject(succeeded);
            yield* jumpTo(7, 3);
            yield* quiet;
            expect(yield* client.ended(runAt(7, 3))).toMatchObject(succeeded);
          }).pipe(Effect.scoped);
          const client = yield* pico({ crons: [nightly] });
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(7, 3)]);
        }),
      ),
  );

  it.effect(
    "runs once for the latest due time pico was off at, and never again once it is no longer registered",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const client = yield* pico({ crons: [nightly] });
            yield* jumpTo(6, 3);
            yield* quiet;
            yield* client.ended(runAt(6, 3));
          }).pipe(Effect.scoped);
          yield* jumpTo(9, 8);
          yield* Effect.gen(function* () {
            const client = yield* pico({ crons: [nightly] });
            yield* quiet;
            expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(9, 3)]);
            yield* client.ended(runAt(9, 3));
          }).pipe(Effect.scoped);
          const client = yield* pico();
          yield* jumpTo(12, 8);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(9, 3)]);
        }),
      ),
  );

  it.effect("runs only at the times of its new expression once pico starts with that one", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const client = yield* pico({ crons: [nightly] });
          yield* jumpTo(6, 3);
          yield* quiet;
          yield* client.ended(runAt(6, 3));
        }).pipe(Effect.scoped);
        yield* jumpTo(6, 3, 30);
        const client = yield* pico({ crons: [{ ...nightly, expression: "0 4 * * *" }] });
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        yield* jumpTo(6, 4);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(6, 4)]);
        yield* client.ended(runAt(6, 4));
        yield* jumpTo(7, 3);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(6, 4)]);
        yield* jumpTo(7, 4);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(6, 4), runAt(7, 4)]);
      }),
    ),
  );

  it.effect("runs for a due time pico was off at before its first run, once per start", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        yield* Effect.scoped(Effect.andThen(pico({ crons: [nightly] }), quiet));
        yield* jumpTo(8, 10);
        yield* Effect.gen(function* () {
          const client = yield* pico({ crons: [nightly] });
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(8, 3)]);
          yield* client.ended(runAt(8, 3));
        }).pipe(Effect.scoped);
        const client = yield* pico({ crons: [nightly] });
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(8, 3)]);
      }),
    ),
  );

  it.effect("counts from when pico started, also when that is saved after a due time", () =>
    scenario(({ jumpTo, quiet, sql, pico }) =>
      Effect.gen(function* () {
        yield* Effect.scoped(Effect.asVoid(pico()));
        yield* sql(
          "CREATE TRIGGER full BEFORE INSERT ON crons BEGIN SELECT RAISE(ABORT, 'disk full'); END",
        );
        const client = yield* pico({ crons: [nightly] });
        yield* quiet;
        yield* jumpTo(6, 3);
        yield* quiet;
        yield* sql("DROP TRIGGER full");
        yield* jumpTo(6, 3, 5);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3)]);
      }),
    ),
  );

  it.effect("skips a due time while its run before that has not ended, and runs at the next", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        const client = yield* pico({ crons: [nightly] });
        yield* client.hold("run-tests");
        yield* jumpTo(6, 3);
        yield* client.until("run-tests head-of-pico starts");
        yield* jumpTo(7, 3);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        yield* client.release("run-tests");
        yield* client.ended(runAt(6, 3));
        yield* jumpTo(7, 9);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        yield* jumpTo(8, 3);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(8, 3)]);
      }),
    ),
  );

  it.effect("makes no label for a due time it skips", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        const lines: Array<Line> = [];
        const client = yield* logged(
          pico({ crons: [{ expression: "0 3 * * *", payload: () => ({ repo: "loud" }) }] }),
          lines,
        ).pipe(Effect.map(({ value }) => value));
        yield* logged(
          Effect.gen(function* () {
            yield* client.hold("run-tests");
            yield* jumpTo(6, 3);
            yield* client.until("run-tests head-of-loud starts");
            yield* jumpTo(7, 3);
            yield* quiet;
          }),
          lines,
        );
        expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        expect(lines.filter(({ text }) => text.includes("has no label"))).toHaveLength(1);
        yield* client.release("run-tests");
      }),
    ),
  );

  it.effect("whose run could not be saved runs within a minute, or when pico starts again", () =>
    scenario(({ sql, jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        const refuse = sql(
          "CREATE TRIGGER full BEFORE INSERT ON executions BEGIN SELECT RAISE(ABORT, 'disk full'); END",
        );
        const accept = sql("DROP TRIGGER full");
        yield* Effect.gen(function* () {
          const client = yield* pico({ crons: [nightly] });
          yield* quiet;
          yield* refuse;
          yield* jumpTo(6, 3);
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          yield* accept;
          yield* jumpTo(6, 3, 1);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
          yield* client.ended(runAt(6, 3));
          yield* refuse;
          yield* jumpTo(7, 3);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        }).pipe(Effect.scoped);
        yield* accept;
        const client = yield* pico({ crons: [nightly] });
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(7, 3)]);
      }),
    ),
  );

  it.effect(
    "gives its payload the due time, and runs once for crons due together and for the later of two it missed",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          const payload = (due: Date) => {
            const repo = due.toISOString();
            due.setFullYear(2030);
            return { repo };
          };
          const crons = [nightly.expression, "0 3,5 * * *"].map((expression) => ({
            expression,
            payload,
          }));
          const client = yield* pico({ crons });
          yield* jumpTo(6, 3, 0, 1);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
          expect((yield* client.ended(runAt(6, 3))).payload).toEqual({
            repo: at(6, 3).toISOString(),
          });
          yield* jumpTo(7, 6);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3), runAt(7, 5)]);
        }),
      ),
  );

  it.effect("whose payload throws skips that due time and runs at the next", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        let fails = true;
        const payload = () => {
          if (fails) throw new Error("no repo today");
          return { repo: "pico" };
        };
        const client = yield* pico({ crons: [{ ...nightly, payload }] });
        yield* jumpTo(6, 3);
        yield* quiet;
        fails = false;
        yield* jumpTo(6, 9);
        yield* quiet;
        expect(yield* runs(client)).toEqual([]);
        yield* jumpTo(7, 3);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(7, 3)]);
      }),
    ),
  );
});
