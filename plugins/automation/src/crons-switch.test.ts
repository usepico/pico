import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { always } from "../test/acme.ts";
import { at, check, nightly, runAt, runs, scenario } from "../test/cron-time.ts";

const every = { expression: "* * * * *", payload: () => ({ repo: "pico" }) };

const stateOf = (client: { readonly automations: Effect.Effect<ReadonlyArray<unknown>> }) =>
  Effect.map(client.automations, (all) =>
    (all as ReadonlyArray<{ name: string; crons: unknown; cronsOn: boolean }>).find(
      ({ name }) => name === check,
    ),
  );

describe("the switch of the crons", () => {
  it.effect(
    "off by the plugin's default: no timed run, the crons shown with the switch off and no next time, and a start by hand runs",
    () =>
      scenario(({ jumpTo, quiet, pico, waitFor }) =>
        Effect.gen(function* () {
          const client = yield* pico({ crons: always(every), cronsOn: false });
          const overview = yield* client.reader("pico/automation/overview", {});
          for (const minute of [1, 2, 3]) {
            yield* jumpTo(5, 10, minute, 5);
            yield* quiet;
          }
          expect(yield* runs(client)).toEqual([]);
          expect(yield* stateOf(client)).toMatchObject({ crons: ["* * * * *"], cronsOn: false });
          yield* waitFor(() => overview.items.length > 0);
          const latest = overview.items.at(-1) as ReadonlyArray<{
            automation: string;
            next: number | null;
            crons: unknown;
            cronsOn: boolean;
          }>;
          expect(latest.find(({ automation }) => automation === check)).toMatchObject({
            crons: ["* * * * *"],
            cronsOn: false,
            next: null,
          });
          const id = "01KDVDNA006WS0A7AS7VS1T4TR";
          expect(yield* client.start(id, check, { repo: "hand" })).toEqual({ _tag: "Started" });
          expect((yield* client.ended(id)).status).toBe("succeeded");
          yield* overview.close;
        }),
      ),
  );

  it.effect(
    "on and off are kept across restarts: on runs the next minute, off ends timed runs but lets a running execution end",
    () =>
      scenario(({ jumpTo, quiet, pico, tick }) =>
        Effect.gen(function* () {
          const byMinute = {
            expression: "* * * * *",
            payload: (due: Date) => ({ repo: `m${due.getMinutes()}` }),
          };
          const options = { crons: always(byMinute), cronsOn: false } as const;
          yield* Effect.gen(function* () {
            const client = yield* pico(options);
            yield* quiet;
            expect(yield* client.setCrons(check, true)).toEqual({ _tag: "Saved" });
            yield* jumpTo(5, 10, 1, 5);
            yield* client.ended(runAt(5, 10, 1));
          }).pipe(Effect.scoped);
          yield* Effect.gen(function* () {
            const client = yield* pico(options);
            yield* quiet;
            expect(yield* stateOf(client)).toMatchObject({ cronsOn: true });
            yield* client.hold("run-tests");
            yield* jumpTo(5, 10, 2, 10);
            const started = Effect.map(client.did, (lines) =>
              lines.includes(`run-tests head-of-m${at(5, 10, 2).getMinutes()} starts`),
            );
            while (!(yield* started)) yield* tick;
            expect(yield* client.setCrons(check, false)).toEqual({ _tag: "Saved" });
            yield* quiet;
            expect((yield* client.execution(runAt(5, 10, 2))).status).toBe("running");
            yield* client.release("run-tests");
            expect((yield* client.ended(runAt(5, 10, 2))).status).toBe("succeeded");
            yield* jumpTo(5, 10, 5, 10);
            yield* quiet;
          }).pipe(Effect.scoped);
          const client = yield* pico(options);
          yield* quiet;
          expect(yield* stateOf(client)).toMatchObject({ cronsOn: false });
          yield* jumpTo(5, 10, 7, 10);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(5, 10, 1), runAt(5, 10, 2)]);
        }),
      ),
  );

  it.effect(
    "turned on after a week off runs nothing at once, and first runs at the next due time",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          const client = yield* pico({ crons: always(nightly), cronsOn: false });
          yield* quiet;
          yield* jumpTo(12, 10);
          yield* quiet;
          yield* client.setCrons(check, true);
          yield* quiet;
          yield* jumpTo(12, 10, 2);
          yield* quiet;
          expect(yield* runs(client)).toEqual([]);
          yield* jumpTo(13, 3);
          yield* client.ended(runAt(13, 3));
          expect(yield* runs(client)).toEqual([runAt(13, 3)]);
        }),
      ),
  );

  it.effect(
    "turned off and on again between two answers of the crons function counts from the time it was turned on, and a switch that already holds changes no counting",
    () =>
      scenario(({ jumpTo, quiet, pico }) =>
        Effect.gen(function* () {
          let silent = false;
          const client = yield* pico({
            crons: () => (silent ? Effect.never : Effect.succeed([nightly])),
          });
          yield* quiet;
          silent = true;
          yield* jumpTo(6, 3, 0, 30);
          yield* jumpTo(6, 3, 0, 45);
          yield* quiet;
          yield* client.setCrons(check, true);
          yield* quiet;
          silent = false;
          yield* jumpTo(6, 3, 2);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
          silent = true;
          yield* jumpTo(7, 3, 0, 30);
          yield* jumpTo(7, 3, 0, 45);
          yield* quiet;
          yield* client.setCrons(check, false);
          yield* client.setCrons(check, true);
          silent = false;
          yield* jumpTo(7, 3, 2);
          yield* quiet;
          expect(yield* runs(client)).toEqual([runAt(6, 3)]);
        }),
      ),
  );

  it.effect("turned off while the crons function is still answering lets no run begin", () =>
    scenario(({ jumpTo, quiet, pico }) =>
      Effect.gen(function* () {
        let slow = true;
        const client = yield* pico({
          crons: () =>
            Effect.andThen(slow ? Effect.sleep("5 seconds") : Effect.void, Effect.succeed([every])),
        });
        expect(yield* client.setCrons(check, false)).toEqual({ _tag: "Saved" });
        slow = false;
        yield* jumpTo(5, 10, 0, 6);
        yield* quiet;
        yield* jumpTo(5, 10, 2, 5);
        yield* quiet;
        expect(yield* runs(client)).toEqual([]);
      }),
    ),
  );

  it.effect("turned off while the payload of its run is made lets that run not begin", () =>
    scenario(({ jumpTo, quiet, pico, sql }) =>
      Effect.gen(function* () {
        let turnOff = false;
        const client = yield* pico({
          crons: always({
            ...every,
            payload: () => {
              // What a set-crons to off that is answered at this moment leaves in the database.
              if (turnOff) Effect.runSync(sql("UPDATE crons SET chosen = 0, expressions = '[]'"));
              return { repo: "pico" };
            },
          }),
        });
        yield* quiet;
        turnOff = true;
        yield* jumpTo(5, 10, 1, 5);
        yield* quiet;
        expect(yield* runs(client)).toEqual([]);
        turnOff = false;
        yield* jumpTo(5, 10, 2, 10);
        yield* quiet;
        expect(yield* runs(client)).toEqual([]);
        yield* client.setCrons(check, true);
        yield* jumpTo(5, 10, 3, 15);
        yield* client.ended(runAt(5, 10, 3));
      }),
    ),
  );

  it.effect(
    "turned on starts its run at the due time and tells the overview, and turned off takes the next time away at once",
    () =>
      scenario(({ jumpTo, quiet, pico, waitFor }) =>
        Effect.gen(function* () {
          const client = yield* pico({ crons: always(every), cronsOn: false });
          const overview = yield* client.reader("pico/automation/overview", {});
          yield* quiet;
          const latest = () =>
            (
              overview.items.at(-1) as ReadonlyArray<{
                automation: string;
                cronsOn: boolean;
                next: number | null;
              }>
            ).find(({ automation }) => automation === check);
          expect(latest()).toMatchObject({ cronsOn: false, next: null });
          yield* client.setCrons(check, true);
          yield* waitFor(() => latest()?.cronsOn === true);
          expect(latest()?.next).toBe(at(5, 10, 1).getTime());
          yield* jumpTo(5, 10, 1);
          yield* client.ended(runAt(5, 10, 1));
          yield* client.setCrons(check, false);
          yield* waitFor(() => latest()?.cronsOn === false);
          expect(latest()?.next).toBeNull();
          yield* overview.close;
        }),
      ),
  );

  it.effect("turned off marks its counting as ended in the database at once", () =>
    scenario(({ jumpTo, quiet, pico, query }) =>
      Effect.gen(function* () {
        let silent = false;
        const client = yield* pico({
          crons: () => (silent ? Effect.never : Effect.succeed([every])),
        });
        yield* quiet;
        silent = true;
        yield* jumpTo(5, 10, 2);
        yield* client.setCrons(check, false);
        const [row] = yield* query("SELECT chosen, expressions FROM crons");
        expect(row).toEqual({ chosen: 0, expressions: "[]" });
      }),
    ),
  );

  it.effect("for an automation no plugin registers answers NoAutomation and saves nothing", () =>
    scenario(({ pico, quiet, query }) =>
      Effect.gen(function* () {
        const client = yield* pico({ crons: always(every) });
        yield* quiet;
        expect(yield* client.setCrons("acme/nope/x", false)).toEqual({ _tag: "NoAutomation" });
        const rows = yield* query("SELECT automation FROM crons");
        expect(rows.map((row) => row["automation"])).not.toContain("acme/nope/x");
      }),
    ),
  );
});
