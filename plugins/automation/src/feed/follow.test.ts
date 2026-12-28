import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { nth, pruned, world } from "../../test/pico.ts";

interface Followed {
  readonly id: string;
  readonly status: string;
  readonly steps: ReadonlyArray<{
    readonly name: string;
    readonly attempt: number;
    readonly status: string;
    readonly error: Schema.Json;
  }>;
  readonly slots: ReadonlyArray<{ readonly group: string; readonly state: string }>;
  readonly holders: ReadonlyArray<{
    readonly group: string;
    readonly executions: ReadonlyArray<{ readonly id: string; readonly label: string | null }>;
  }>;
  readonly children: ReadonlyArray<{
    readonly id: string;
    readonly label: string | null;
    readonly status: string;
  }>;
  readonly startedBy: {
    readonly id: string;
    readonly automation: string;
    readonly label: string | null;
  } | null;
}

const states = (items: Array<Schema.Json>) => items as unknown as Array<Followed | null>;

const shown = (state: Followed | null) =>
  state === null
    ? "none"
    : `${state.status}: ${state.steps.map((step) => `${step.name}#${step.attempt} ${step.status}`).join(", ")}`;

const lastOf = (reader: { readonly items: Array<Schema.Json> }) => states(reader.items).at(-1);

// Whether the wanted states are among the seen ones, in that order.
const inOrder = (seen: ReadonlyArray<string>, wanted: ReadonlyArray<string>) => {
  let at = 0;
  for (const state of seen) if (state === wanted[at]) at += 1;
  return at === wanted.length;
};

describe("pico/automation/follow", () => {
  it.effect(
    "names who holds the slot an execution waits for, and shows that it holds it once the first ends",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, waitFor } = yield* world();
        const { reader, start, hold, release, until, slotted } = yield* pico();
        yield* hold("work-a");
        yield* hold("work-c");
        yield* start(nth(1), "acme/ci/queued", { name: "a", group: "G" });
        yield* until("work-a starts");
        const follow = yield* reader("pico/automation/follow", { execution: nth(2) });
        yield* start(nth(2), "acme/ci/queued", { name: "b", group: "G" });
        yield* slotted(nth(2), "waiting");
        yield* waitFor(() => lastOf(follow)?.holders[0]?.executions.length === 1);
        const waiting = lastOf(follow);
        expect(waiting?.slots).toMatchObject([{ group: "G", state: "waiting" }]);
        expect(waiting?.holders).toEqual([
          {
            group: "G",
            executions: [{ id: nth(1), automation: "acme/ci/queued", label: "turn of a" }],
          },
        ]);
        yield* start(nth(3), "acme/ci/queued", { name: "c", group: "G", priority: 5 });
        yield* slotted(nth(3), "waiting");
        yield* quiet;
        yield* release("work-a");
        yield* until("work-c starts");
        yield* waitFor(() =>
          states(follow.items).some(
            (state) =>
              state?.slots[0]?.state === "waiting" &&
              state.holders[0]?.executions.map(({ id }) => id).join() === nth(3),
          ),
        );
        yield* quiet;
        expect(
          states(follow.items).some(
            (state) =>
              state?.slots[0]?.state === "waiting" &&
              state.holders[0]?.executions.map(({ id }) => id).join() === nth(3),
          ),
        ).toBe(true);
        // A third execution that enters the line changes nothing for it, and gives no item.
        expect(
          follow.items.every(
            (item, n) => n === 0 || JSON.stringify(item) !== JSON.stringify(follow.items[n - 1]),
          ),
        ).toBe(true);
        expect(
          states(follow.items).every((state) => (state?.holders[0]?.executions.length ?? 0) <= 1),
        ).toBe(true);
        yield* release("work-c");
        yield* until("work-b ends");
        yield* waitFor(() => lastOf(follow)?.status === "succeeded");
        yield* quiet;
        const done = lastOf(follow);
        expect(done?.status).toBe("succeeded");
        expect(states(follow.items).some((state) => state?.slots[0]?.state === "held")).toBe(true);
        expect(
          states(follow.items).some((state) => state?.holders[0]?.executions.length === 0),
        ).toBe(false);
        yield* follow.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names an execution that holds a slot and waits for a second one of the group as its own holder",
    () =>
      Effect.gen(function* () {
        const { pico, waitFor } = yield* world();
        const { reader, start, slotted } = yield* pico();
        const follow = yield* reader("pico/automation/follow", { execution: nth(1) });
        yield* start(nth(1), "acme/ci/nests", { name: "a", group: "G" });
        yield* slotted(nth(1), "waiting");
        yield* waitFor(() => lastOf(follow)?.holders[0]?.executions.length === 1);
        expect(lastOf(follow)?.holders).toEqual([
          { group: "G", executions: [{ id: nth(1), automation: "acme/ci/nests", label: null }] },
        ]);
        yield* follow.close;
      }).pipe(Effect.scoped),
  );

  it.effect("names an execution once when it holds two slots of the group", () =>
    Effect.gen(function* () {
      const { pico, waitFor } = yield* world();
      const { reader, start, hold, release, until, slotted } = yield* pico({ groups: { G: 2 } });
      yield* hold("work-a");
      yield* start(nth(1), "acme/ci/nests", { name: "a", group: "G" });
      yield* until("work-a starts");
      const follow = yield* reader("pico/automation/follow", { execution: nth(2) });
      yield* start(nth(2), "acme/ci/queued", { name: "b", group: "G" });
      yield* slotted(nth(2), "waiting");
      yield* waitFor(() => lastOf(follow)?.holders[0]?.executions.length === 1);
      expect(lastOf(follow)?.holders).toEqual([
        { group: "G", executions: [{ id: nth(1), automation: "acme/ci/nests", label: null }] },
      ]);
      yield* release("work-a");
      yield* follow.close;
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each state of an execution with two steps, the second failing once, in order",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, waitFor } = yield* world();
        const { reader, start, hold, release, until } = yield* pico();
        yield* hold("pair-one");
        yield* hold("pair-two");
        yield* start(nth(1), "acme/ci/pair", { name: "p" });
        const follow = yield* reader("pico/automation/follow", { execution: nth(1) });
        yield* until("pair-one starts");
        yield* waitFor(() => shown(lastOf(follow) ?? null) === "running: pair-one#1 running");
        yield* release("pair-one");
        yield* until("pair-one ends");
        yield* waitFor(
          () =>
            shown(lastOf(follow) ?? null) ===
            "running: pair-one#1 succeeded, two#1 failed, two#2 running",
        );
        yield* release("pair-two");
        yield* waitFor(() => lastOf(follow)?.status === "succeeded");
        yield* quiet;
        const seen = states(follow.items).map(shown);
        expect(
          inOrder(seen, [
            "running: pair-one#1 running",
            "running: pair-one#1 succeeded, two#1 running",
            "running: pair-one#1 succeeded, two#1 failed",
            "running: pair-one#1 succeeded, two#1 failed, two#2 running",
            "succeeded: pair-one#1 succeeded, two#1 failed, two#2 succeeded",
          ]),
        ).toBe(true);
        expect(seen.every((state, n) => state !== seen[n - 1])).toBe(true);
        expect(states(follow.items).at(-1)?.steps[1]?.error).toBe("refused 1");
        yield* follow.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists the children with their label and status, changes when one starts and ends, and names the parent for a child",
    () =>
      Effect.gen(function* () {
        const { pico, waitFor } = yield* world();
        const { reader, start, hold, release, until, childOf } = yield* pico();
        yield* hold("run-tests");
        const follow = yield* reader("pico/automation/follow", { execution: nth(1) });
        yield* start(nth(1), "acme/ci/fanout", { name: "f" });
        yield* until("run-tests f-1 starts");
        yield* waitFor(() => lastOf(follow)?.children[0]?.status === "running");
        const first = yield* childOf(nth(1));
        const asChild = yield* reader("pico/automation/follow", { execution: first });
        yield* release("run-tests");
        yield* until("run-tests f-2 ends");
        yield* waitFor(() => lastOf(follow)?.status === "succeeded");
        yield* waitFor(() => lastOf(asChild)?.startedBy != null);
        const seen = states(follow.items).map((state) =>
          (state?.children ?? []).map(({ label, status }) => `${label} ${status}`).join(", "),
        );
        expect(
          inOrder(seen, [
            "commit f-1 running",
            "commit f-1 succeeded, commit f-2 running",
            "commit f-1 succeeded, commit f-2 succeeded",
          ]),
        ).toBe(true);
        expect(states(follow.items).at(-1)?.status).toBe("succeeded");
        expect(states(asChild.items).at(-1)?.startedBy).toEqual({
          id: nth(1),
          automation: "acme/ci/fanout",
          label: "f",
        });
        expect(states(follow.items).at(-1)?.startedBy).toBeNull();
        yield* follow.close;
        yield* asChild.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is null without failing for an id that no execution has, shows it once one starts, and is null again once it is deleted",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const { pico, moveTo, now, waitFor } = its;
        const client = yield* pico();
        const { reader, start, ended } = client;
        const follow = yield* reader("pico/automation/follow", { execution: nth(1) });
        yield* waitFor(() => follow.items.length === 1);
        expect(follow.items).toEqual([null]);
        yield* start(nth(1), "acme/tests/run", { sha: "a" });
        yield* ended(nth(1));
        yield* waitFor(() => lastOf(follow)?.status === "succeeded");
        expect(
          states(follow.items)
            .map((state) => state?.status ?? null)
            .filter((status, n, all) => status !== all[n - 1]),
        ).toEqual([null, "running", "succeeded"]);
        yield* moveTo(now() + 3 * 86_400_000);
        yield* pruned(its, client, 2);
        yield* waitFor(() => follow.items.at(-1) === null);
        expect(follow.items.at(-1)).toBeNull();
        yield* follow.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "drops the parent of a child that stays when the parent is deleted, in follow and in watch of the child's automation",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const { pico, moveTo, now, waitFor } = its;
        const client = yield* pico();
        const { reader, start, ended } = client;
        yield* start(nth(1), "acme/ci/beside", { name: "f-1" });
        yield* ended(nth(1));
        const parent = yield* reader("pico/automation/follow", { execution: nth(1) });
        yield* waitFor(() => lastOf(parent)?.children[0] !== undefined);
        const child = lastOf(parent)?.children[0]?.id ?? "";
        const asChild = yield* reader("pico/automation/follow", { execution: child });
        const listed = yield* reader("pico/automation/watch", { automation: "acme/tests/run" });
        yield* waitFor(() => lastOf(asChild)?.startedBy?.id === nth(1) && listed.items.length > 0);
        expect(lastOf(asChild)?.startedBy?.id).toBe(nth(1));
        yield* moveTo(now() + 1.5 * 86_400_000);
        yield* start(nth(9), "acme/ci/fanout", { name: "f" });
        yield* ended(nth(9));
        yield* moveTo(now() + 1.5 * 86_400_000);
        yield* pruned(its, client, 2);
        const keptOf = () =>
          listed.items.at(-1) as unknown as ReadonlyArray<{
            readonly id: string;
            readonly parent: string | null;
          }>;
        yield* waitFor(
          () =>
            parent.items.at(-1) === null &&
            lastOf(asChild)?.startedBy === null &&
            keptOf().find((item) => item.id === child)?.parent === null,
        );
        expect(lastOf(asChild)?.startedBy).toBeNull();
        const kept = keptOf();
        expect(kept.find((item) => item.id === child)?.parent).toBeNull();
        yield* parent.close;
        yield* asChild.close;
        yield* listed.close;
      }).pipe(Effect.scoped),
  );

  it.effect("shows the steps of an execution once after a restart of pico", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { start, hold, until } = yield* its.pico();
          yield* hold("pair-one");
          yield* start(nth(1), "acme/ci/pair", { name: "p" });
          yield* until("pair-one starts");
        }),
      );
      const { reader, release, until } = yield* its.pico();
      const follow = yield* reader("pico/automation/follow", { execution: nth(1) });
      yield* its.waitFor(() => follow.items.length > 0);
      expect(shown(lastOf(follow) ?? null)).toBe("running: pair-one#1 running");
      yield* release("pair-one");
      yield* until("pair-one ends");
      yield* its.waitFor(() => lastOf(follow)?.status === "succeeded");
      yield* its.quiet;
      expect(
        states(follow.items)
          .at(-1)
          ?.steps.filter((step) => step.name === "pair-one"),
      ).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
