import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { always } from "../../test/acme.ts";
import { nth, world } from "../../test/pico.ts";

interface Entry {
  readonly automation: string;
  readonly next: number | null;
  readonly running: ReadonlyArray<{
    readonly id: string;
    readonly label: string | null;
    readonly doing: Record<string, unknown> | null;
  }>;
  readonly last: { readonly id: string; readonly status: string } | null;
}

const lists = (items: Array<Schema.Json>) => items as unknown as Array<ReadonlyArray<Entry>>;
const of = (list: ReadonlyArray<Entry> | undefined, automation: string) =>
  list?.find((entry) => entry.automation === automation);

// A time in January 2026 in the machine's time zone, which crons count in.
const at = (day: number, hour: number, minute = 0, second = 0) =>
  DateTime.toDateUtc(
    DateTime.makeZonedUnsafe(
      { year: 2026, month: 1, day, hour, minute, second },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );

describe("pico/automation/overview", () => {
  it.effect(
    "lists every registered automation in the order automations lists, with what each running execution does now, and the last that ended",
    () =>
      Effect.gen(function* () {
        const { pico, waitFor } = yield* world();
        const { reader, start, hold, release, until, automations, ended } = yield* pico();
        yield* hold("work-a");
        const overview = yield* reader("pico/automation/overview", {});
        yield* waitFor(() => overview.items.length > 0);
        const names = (yield* automations).map(({ name }) => name);
        expect(lists(overview.items)[0]?.map((entry) => entry.automation)).toEqual(names);
        yield* start(nth(1), "acme/ci/queued", { name: "a", group: "G" });
        yield* until("work-a starts");
        yield* start(nth(2), "acme/ci/queued", { name: "b", group: "G" });
        yield* waitFor(() => {
          const [waits, runs] = of(lists(overview.items).at(-1), "acme/ci/queued")?.running ?? [];
          return waits?.doing?._tag === "WaitingForSlot" && runs?.doing?._tag === "RunningStep";
        });
        const waiting = of(lists(overview.items).at(-1), "acme/ci/queued");
        expect(waiting?.running.map(({ id, label, doing }) => ({ id, label, doing }))).toEqual([
          {
            id: nth(2),
            label: "turn of b",
            doing: { _tag: "WaitingForSlot", group: "G", since: expect.any(Number) },
          },
          {
            id: nth(1),
            label: "turn of a",
            doing: { _tag: "RunningStep", name: "work-a", since: expect.any(Number) },
          },
        ]);
        expect(waiting?.last).toBeNull();
        yield* release("work-a");
        yield* ended(nth(1));
        yield* ended(nth(2));
        yield* waitFor(() => {
          const queued = of(lists(overview.items).at(-1), "acme/ci/queued");
          return queued?.running.length === 0 && queued.last !== null;
        });
        const done = of(lists(overview.items).at(-1), "acme/ci/queued");
        expect(done?.running).toEqual([]);
        expect(done?.last?.id).toBe(nth(2));
        yield* overview.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives as last the newest started of the executions that ended, not the one that ended last",
    () =>
      Effect.gen(function* () {
        const { pico, waitFor } = yield* world();
        const { reader, start, hold, release, until, ended } = yield* pico();
        yield* hold("work-a");
        yield* hold("work-b");
        const overview = yield* reader("pico/automation/overview", {});
        yield* start(nth(1), "acme/ci/queued", { name: "a", group: "G1" });
        yield* until("work-a starts");
        yield* start(nth(2), "acme/ci/queued", { name: "b", group: "G2" });
        yield* until("work-b starts");
        yield* release("work-b");
        yield* ended(nth(2));
        yield* release("work-a");
        yield* ended(nth(1));
        yield* waitFor(() => {
          const queued = of(lists(overview.items).at(-1), "acme/ci/queued");
          return queued?.running.length === 0 && queued.last !== null;
        });
        expect(of(lists(overview.items).at(-1), "acme/ci/queued")?.last?.id).toBe(nth(2));
        yield* overview.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says a child is what its parent does while it waits for it, and null while it sleeps",
    () =>
      Effect.gen(function* () {
        const { pico, waitFor, tick } = yield* world();
        const { reader, start, hold, release, until, execution } = yield* pico();
        yield* hold("run-tests");
        const overview = yield* reader("pico/automation/overview", {});
        yield* start(nth(1), "acme/ci/relay", { name: "x" });
        yield* start(nth(2), "acme/ci/nap", { seconds: 86_400 });
        yield* until("lie-down ends");
        yield* until("run-tests x starts");
        const nap = (list: ReadonlyArray<Entry> | undefined) =>
          of(list, "acme/ci/nap")?.running[0]?.doing;
        yield* Effect.repeat(Effect.tap(execution(nth(2)), tick), {
          until: ({ steps }) =>
            steps.length > 0 && steps.every((step) => step.status === "succeeded"),
        });
        yield* waitFor(
          () =>
            of(lists(overview.items).at(-1), "acme/ci/relay")?.running[0]?.doing?._tag ===
              "RunningChild" && nap(lists(overview.items).at(-1)) === null,
        );
        const latest = lists(overview.items).at(-1);
        expect(of(latest, "acme/ci/relay")?.running[0]?.doing).toEqual({
          _tag: "RunningChild",
          id: expect.any(String),
          automation: "acme/tests/run",
          label: "commit x",
          since: expect.any(Number),
        });
        expect(of(latest, "acme/ci/nap")?.running[0]?.doing).toBeNull();
        yield* release("run-tests");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the next due time of the earliest cron, also after it has come due and its run was skipped, and runs no timer without a reader",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, moveTo, sleeping, waitFor } = yield* world(at(5, 10, 7, 30).getTime());
        const cron = (expression: string) => ({ expression, payload: () => ({ repo: "r" }) });
        const { reader, hold, release, until } = yield* pico({
          crons: always(cron("0 3 * * *"), cron("*/10 * * * *")),
        });
        yield* hold("run-tests");
        yield* quiet;
        const idle = sleeping();
        const brief = yield* reader("pico/automation/overview", {});
        yield* waitFor(() => sleeping() > idle);
        yield* brief.close;
        yield* quiet;
        expect(sleeping()).toBe(idle);
        const overview = yield* reader("pico/automation/overview", {});
        yield* waitFor(() => overview.items.length > 0);
        const nextOf = () => of(lists(overview.items).at(-1), "acme/ci/check")?.next;
        expect(nextOf()).toBe(at(5, 10, 10).getTime());
        yield* moveTo(at(5, 10, 10).getTime());
        yield* until("run-tests head-of-r starts");
        const doingOf = (automation: string) =>
          of(lists(overview.items).at(-1), automation)?.running[0]?.doing?._tag;
        // Every write of the running execution is done and seen: the parent waits for its child,
        // which runs its held step. Held, nothing writes until the release.
        yield* waitFor(
          () =>
            doingOf("acme/ci/check") === "RunningChild" &&
            doingOf("acme/tests/run") === "RunningStep",
        );
        expect(nextOf()).toBe(at(5, 10, 20).getTime());
        yield* quiet;
        const before = overview.items.length;
        // The run of this due time is skipped, as the one before it still runs.
        yield* moveTo(at(5, 10, 20).getTime());
        yield* waitFor(() => nextOf() === at(5, 10, 30).getTime());
        yield* quiet;
        // The timer alone moves it: one item, and nothing else was written.
        expect(overview.items.length).toBe(before + 1);
        expect(nextOf()).toBe(at(5, 10, 30).getTime());
        yield* overview.close;
        yield* release("run-tests");
      }).pipe(Effect.scoped),
  );

  it.effect("gives the 3:00 cron as the next one when it comes before the other", () =>
    Effect.gen(function* () {
      const { pico, waitFor } = yield* world(at(5, 2, 59, 30).getTime());
      const cron = (expression: string) => ({ expression, payload: () => ({ repo: "r" }) });
      const { reader } = yield* pico({ crons: always(cron("0 3 * * *"), cron("30 3 * * *")) });
      const overview = yield* reader("pico/automation/overview", {});
      yield* waitFor(() => overview.items.length > 0);
      expect(of(lists(overview.items).at(-1), "acme/ci/check")?.next).toBe(at(5, 3).getTime());
      yield* overview.close;
    }).pipe(Effect.scoped),
  );
});
