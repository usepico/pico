import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { always } from "../test/acme.ts";
import { at, check, nightly, runAt, runs, scenario } from "../test/cron-time.ts";
import { type Line, logged } from "../test/logged.ts";

const every = (expression: string) => ({ expression, payload: () => ({ repo: "pico" }) });

interface Seen {
  readonly automation: string;
  readonly crons: ReadonlyArray<string> | null;
  readonly cronsOn: boolean;
  readonly next: number | null;
}

const seen = (items: ReadonlyArray<unknown>, automation: string) =>
  (items.at(-1) as ReadonlyArray<Seen> | undefined)?.find((each) => each.automation === automation);

const errorsOf = (lines: ReadonlyArray<Line>, automation: string) =>
  lines
    .filter(({ level, text }) => level === "Error" && text.includes(automation))
    .map(({ text }) => text);

const hangs = {
  "ignores an interrupt": () => Effect.uninterruptible(Effect.never),
  "has a finalizer that hangs": () => Effect.onInterrupt(Effect.never, () => Effect.never),
};

describe("the crons function", () => {
  it.effect(
    "is followed while pico runs: runs begin at the new expression, and the overview shows it with its next time",
    () =>
      scenario(({ jumpTo, quiet, pico, waitFor }) =>
        Effect.gen(function* () {
          let expression = "0 3 * * *";
          const client = yield* pico({ crons: () => Effect.sync(() => [every(expression)]) });
          const overview = yield* client.reader("pico/automation/overview", {});
          yield* waitFor(() => seen(overview.items, check)?.crons != null);
          expect(seen(overview.items, check)).toMatchObject({
            crons: ["0 3 * * *"],
            cronsOn: true,
            next: at(6, 3).getTime(),
          });
          expression = "* * * * *";
          yield* jumpTo(5, 10, 1);
          yield* waitFor(() => seen(overview.items, check)?.crons?.[0] === "* * * * *");
          expect(seen(overview.items, check)?.next).toBe(at(5, 10, 2).getTime());
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          yield* jumpTo(5, 10, 2);
          yield* client.ended(runAt(5, 10, 2));
          yield* jumpTo(5, 10, 3);
          yield* client.ended(runAt(5, 10, 3));
          expect(yield* runs(client)).toEqual([runAt(5, 10, 2), runAt(5, 10, 3)]);
          yield* overview.close;
        }),
      ),
  );

  it.effect(
    "counts a changed expression from the moment the change is seen: nothing missed is run, and the next run is at the new time",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          let expression = "0 3 * * *";
          const client = yield* pico({ crons: () => Effect.sync(() => [every(expression)]) });
          yield* quiet;
          yield* jumpTo(6, 2);
          yield* quiet;
          expression = "0 5 * * *";
          yield* jumpTo(6, 10);
          yield* quiet;
          yield* jumpTo(6, 10, 2);
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          yield* jumpTo(7, 5);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(7, 5)]);
        }),
      ),
  );

  it.effect(
    "that answers [] times nothing and still lets a start by hand run, and counts a schedule that appears after it from the moment it is seen",
    () =>
      scenario(({ jumpTo, quiet, pico, waitFor }) =>
        Effect.gen(function* () {
          let crons = [] as ReadonlyArray<ReturnType<typeof every>>;
          const client = yield* pico({ crons: () => Effect.sync(() => crons) });
          const overview = yield* client.reader("pico/automation/overview", {});
          yield* waitFor(() => seen(overview.items, check)?.crons != null);
          expect(seen(overview.items, check)).toMatchObject({ crons: [], next: null });
          yield* jumpTo(8, 3);
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          expect(
            yield* client.start("01KDVDNA006WS0A7AS7VS1T4TR", check, { repo: "hand" }),
          ).toEqual({
            _tag: "Started",
          });
          crons = [nightly];
          yield* jumpTo(8, 10);
          yield* waitFor(() => seen(overview.items, check)?.next === at(9, 3).getTime());
          expect(yield* runs(client)).toEqual(["01KDVDNA006WS0A7AS7VS1T4TR"]);
          yield* jumpTo(9, 3);
          yield* client.ended(runAt(9, 3));
          yield* overview.close;
        }),
      ),
  );

  it.effect(
    "that fails, hangs or answers an expression that never comes due is logged by name once, runs nothing for its automation, holds up no other, and is used again when it recovers",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          const lines: Array<Line> = [];
          let deploys = false;
          const client = yield* logged(
            pico({
              crons: always(every("* * * * *")),
              nap: { crons: () => Effect.never },
              deploy: {
                crons: () =>
                  deploys
                    ? Effect.succeed([{ expression: "* * * * *", payload: () => ({ name: "d" }) }])
                    : Effect.fail("no disk"),
              },
            }),
            lines,
          ).pipe(Effect.map(({ value }) => value));
          yield* quiet;
          const minutes = [1, 2, 3] as const;
          for (const minute of minutes) {
            yield* jumpTo(5, 10, minute);
            yield* quiet;
            yield* client.ended(runAt(5, 10, minute));
          }
          expect(yield* runs(client)).toEqual(minutes.map((minute) => runAt(5, 10, minute)));
          const listed = yield* client.automations;
          const crons = (name: string) => listed.find((each) => each.name === name)?.crons;
          expect([crons(check), crons("acme/ci/nap"), crons("acme/ci/deploy")]).toEqual([
            ["* * * * *"],
            null,
            null,
          ]);
          expect(errorsOf(lines, "acme/ci/nap")).toEqual([
            expect.stringContaining("did not answer in 10 seconds"),
          ]);
          expect(errorsOf(lines, "acme/ci/deploy")).toEqual([expect.stringContaining("no disk")]);
          deploys = true;
          yield* jumpTo(5, 10, 5);
          yield* quiet;
          yield* jumpTo(5, 10, 6);
          yield* quiet;
          const deployed = (yield* client.list({ automation: "acme/ci/deploy" })).map(
            ({ id }) => id,
          );
          expect(deployed).toContain(`acme/ci/deploy@${at(5, 10, 6).toISOString()}`);
          expect(errorsOf(lines, "acme/ci/deploy")).toHaveLength(1);
        }),
      ),
  );

  it.effect(
    "that has not answered yet holds up no other automation's due run, not even up to its timeout",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          const lines: Array<Line> = [];
          const client = yield* logged(
            pico({ crons: always(every("*/5 * * * * *")), nap: { crons: () => Effect.never } }),
            lines,
          ).pipe(Effect.map(({ value }) => value));
          yield* quiet;
          yield* jumpTo(5, 10, 0, 5);
          yield* client.ended(`${check}@${at(5, 10, 0, 5).toISOString()}`);
          expect(errorsOf(lines, "acme/ci/nap")).toEqual([]);
          yield* jumpTo(5, 10, 0, 10);
          yield* client.ended(`${check}@${at(5, 10, 0, 10).toISOString()}`);
          yield* quiet;
          expect(errorsOf(lines, "acme/ci/nap")).toEqual([
            expect.stringContaining("did not answer in 10 seconds"),
          ]);
        }),
      ),
  );

  for (const expression of ["nonsense", "0 25 * * *", "0 3 30 2 *"])
    it.effect(
      `that answers the expression ${expression} keeps its automation listed and startable, and is logged with the expression`,
      () =>
        scenario(({ jumpTo, quiet, pico, waitFor }) =>
          Effect.gen(function* () {
            const lines: Array<Line> = [];
            const client = yield* logged(pico({ crons: always(every(expression)) }), lines).pipe(
              Effect.map(({ value }) => value),
            );
            yield* waitFor(() => errorsOf(lines, check).length > 0);
            yield* jumpTo(5, 10, 5);
            yield* quiet;
            const listed = (yield* client.automations).find(({ name }) => name === check);
            expect(listed).toMatchObject({ crons: null });
            const id = "01KDVDNA006WS0A7AS7VS1T4TR";
            expect(yield* client.start(id, check, { repo: "hand" })).toEqual({ _tag: "Started" });
            expect((yield* client.ended(id)).status).toBe("succeeded");
            const errors = errorsOf(lines, check);
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain(`"${expression}"`);
          }),
        ),
    );

  it.effect("runs as its plugin, so it may call the actions its plugin may call", () =>
    scenario(({ tick, pico }) =>
      Effect.gen(function* () {
        const client = yield* pico({ readsHead: true });
        const listed = () =>
          Effect.map(client.automations, (all) => all.find(({ name }) => name === check));
        while ((yield* listed())?.crons === null) yield* tick;
        expect(yield* client.did).toContain("head cron for acme/ci");
        expect((yield* listed())?.crons).toEqual(["* * * * *"]);
      }),
    ),
  );

  it.effect("calls Setting.get of its own plugin's settings, and follows a saved setting", () =>
    scenario(({ jumpTo, quiet, pico, waitFor }) =>
      Effect.gen(function* () {
        const clean = "acme/scheduled/clean";
        const client = yield* pico({ withScheduled: true });
        const overview = yield* client.reader("pico/automation/overview", {});
        const listed = () => seen(overview.items, clean);
        yield* waitFor(() => listed()?.crons != null);
        expect(listed()).toMatchObject({ crons: ["0 3 * * *"], cronsOn: false });
        yield* client.call("pico/settings/save", {
          set: { "acme/scheduled/cron": "* * * * *", "acme/scheduled/days": 5 },
          reset: [],
        });
        expect(yield* client.setCrons(clean, true)).toEqual({ _tag: "Saved" });
        yield* jumpTo(5, 10, 1, 5);
        yield* waitFor(() => listed()?.crons?.[0] === "* * * * *");
        yield* quiet;
        yield* jumpTo(5, 10, 2, 5);
        yield* quiet;
        expect(listed()).toMatchObject({ crons: ["* * * * *"], cronsOn: true });
        const id = `${clean}@${at(5, 10, 2).toISOString()}`;
        expect((yield* client.ended(id)).payload).toEqual({ days: 5 });
        yield* overview.close;
      }),
    ),
  );

  for (const [kind, hang] of Object.entries(hangs))
    it.effect(
      `that ${kind} is logged after 10 seconds, holds up no other, and is asked again when it recovers`,
      () =>
        scenario(({ jumpTo, quiet, pico }) =>
          Effect.gen(function* () {
            const lines: Array<Line> = [];
            let answers = false;
            const client = yield* logged(
              pico({
                crons: always(every("* * * * *")),
                deploy: {
                  crons: () =>
                    answers
                      ? Effect.succeed([
                          { expression: "* * * * *", payload: () => ({ name: "d" }) },
                        ])
                      : hang(),
                },
              }),
              lines,
            ).pipe(Effect.map(({ value }) => value));
            yield* quiet;
            for (const minute of [1, 2]) {
              yield* jumpTo(5, 10, minute);
              yield* quiet;
              yield* client.ended(runAt(5, 10, minute));
            }
            expect(errorsOf(lines, "acme/ci/deploy")).toEqual([
              expect.stringContaining("did not answer in 10 seconds"),
            ]);
            answers = true;
            yield* jumpTo(5, 10, 3);
            yield* quiet;
            yield* jumpTo(5, 10, 4);
            yield* quiet;
            const deployed = (yield* client.list({ automation: "acme/ci/deploy" })).map(
              ({ id }) => id,
            );
            expect(deployed).toContain(`acme/ci/deploy@${at(5, 10, 4).toISOString()}`);
          }),
        ),
    );

  it.effect(
    "of an automation that was off, or had no crons function, at a start ends its counting, so that a later start with the crons on runs nothing missed in between",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          const failing = { crons: () => Effect.fail("no disk") };
          yield* Effect.gen(function* () {
            const client = yield* pico({ crons: always(nightly) });
            yield* jumpTo(6, 3);
            yield* quiet;
            yield* client.ended(runAt(6, 3));
          }).pipe(Effect.scoped);
          yield* jumpTo(7, 4);
          yield* Effect.scoped(Effect.andThen(pico({ ...failing, cronsOn: false }), quiet));
          yield* jumpTo(9, 8);
          const client = yield* pico({ crons: always(nightly) });
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
          yield* jumpTo(10, 3);
          yield* client.ended(runAt(10, 3));
        }),
      ),
  );

  it.effect(
    "of an automation that had no crons function at a start ends its counting, so that a later start with the crons on runs nothing missed in between",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const client = yield* pico({ crons: always(nightly) });
            yield* jumpTo(6, 3);
            yield* quiet;
            yield* client.ended(runAt(6, 3));
          }).pipe(Effect.scoped);
          yield* jumpTo(7, 4);
          yield* Effect.scoped(Effect.andThen(pico(), quiet));
          yield* jumpTo(9, 8);
          const client = yield* pico({ crons: always(nightly) });
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        }),
      ),
  );

  it.effect(
    "counts a schedule that appears after the crons were turned off and on from when it is seen, not from when they were turned on",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          let crons: Effect.Effect<
            ReadonlyArray<ReturnType<typeof every>>,
            string
          > = Effect.succeed([nightly]);
          const client = yield* pico({ crons: () => crons });
          yield* quiet;
          yield* client.setCrons(check, false);
          yield* jumpTo(5, 10, 1);
          yield* client.setCrons(check, true);
          crons = Effect.fail("no disk");
          yield* jumpTo(5, 10, 5);
          yield* quiet;
          crons = Effect.succeed([every("* * * * *")]);
          yield* jumpTo(5, 10, 7, 30);
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          yield* jumpTo(5, 10, 8, 30);
          yield* client.ended(runAt(5, 10, 8));
          expect(yield* runs(client)).toEqual([runAt(5, 10, 8)]);
        }),
      ),
  );

  it.effect("counts its first schedule from when it answers, not from when it was asked", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        yield* jumpTo(5, 10, 0, 58);
        let asked = false;
        const client = yield* pico({
          crons: () =>
            Effect.as(Effect.sleep(asked ? 0 : "6 seconds"), [every("* * * * *")]).pipe(
              Effect.tap(() => Effect.sync(() => void (asked = true))),
            ),
        });
        yield* jumpTo(5, 10, 1, 4);
        yield* quiet;
        expect(yield* runs(client)).toEqual([]);
        yield* jumpTo(5, 10, 2, 4);
        yield* quiet;
        expect(yield* runs(client)).toEqual([runAt(5, 10, 2)]);
      }),
    ),
  );

  it.effect(
    "counts a changed schedule from when it was seen, also when saving the change failed until after a due time",
    () =>
      scenario(({ jumpTo, quiet, sql, pico }) =>
        Effect.gen(function* () {
          let expression = "0 3 * * *";
          const client = yield* pico({ crons: () => Effect.sync(() => [every(expression)]) });
          yield* quiet;
          yield* sql(
            "CREATE TRIGGER full BEFORE UPDATE ON crons BEGIN SELECT RAISE(ABORT, 'disk full'); END",
          );
          expression = "0 5 * * *";
          yield* jumpTo(5, 10, 1);
          yield* quiet;
          yield* jumpTo(6, 5, 2);
          yield* quiet;
          yield* sql("DROP TRIGGER full");
          yield* jumpTo(6, 5, 4);
          yield* client.ended(runAt(6, 5));
        }),
      ),
  );
});
