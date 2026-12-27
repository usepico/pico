// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { AutomationPage } from "@usepico/automation-ui/api";
import { picoDouble, show, wait } from "../test/automation.ts";

const now = 1_700_000_000_000;
const minute = 60_000;
const name = "acme/ops/tick";

const run = (n: number, extra: object = {}) => ({
  id: `${name}@${now - n * minute}`,
  automation: name,
  parent: null,
  label: null,
  status: "succeeded",
  errorLine: null,
  started: now - n * minute,
  ended: now - n * minute + 1000,
  ...extra,
});

const tick = {
  name,
  description: "Does a small thing.",
  crons: ["* * * * *"],
  payload: { type: "object", properties: {} },
};

const open = (executions: ReadonlyArray<object>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const pico = picoDouble([tick]);
    const page = yield* show(AutomationPage, { automation: name }, pico.layer);
    yield* pico.executions(name, executions as never);
    yield* pico.overview([{ automation: name, next: now + minute, running: [], last: null }]);
    yield* wait("1 second");
    return { pico, page };
  });

describe("the page of an automation", () => {
  it.effect(
    "shows three or more scheduled successes in a row as one line that opens to each, and a failure or a hand start alone",
    () =>
      Effect.gen(function* () {
        const runs = [
          { ...run(1), id: "01HAND", started: now - 30_000, ended: now - 20_000 },
          run(2),
          run(3),
          run(4),
          run(5, { status: "failed", errorLine: "disk full" }),
          run(6),
          run(7),
        ];
        const { page } = yield* open(runs);
        expect(page.texts("ol > li > button").slice(0, 3)).toStrictEqual([
          expect.stringContaining("Started"),
          expect.stringContaining("3 succeeded on schedule"),
          expect.stringContaining("disk full"),
        ]);
        expect(page.all("ol > li")).toHaveLength(5);
        const fold = page.one("ol button[aria-expanded]");
        expect(fold?.getAttribute("aria-expanded")).toBe("false");
        yield* page.click(fold);
        expect(fold?.getAttribute("aria-expanded")).toBe("true");
        expect(page.all("ol li div button")).toHaveLength(3);
        yield* page.click(fold);
        expect(page.all("ol li div button")).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a folded line open when a new execution pushes the oldest one out of the list",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open([run(1), run(2), run(3), run(4)]);
        yield* page.click(page.one("ol button[aria-expanded]"));
        expect(page.all("ol li div button")).toHaveLength(4);
        yield* pico.executions(name, [run(0), run(1), run(2), run(3)] as never);
        yield* wait("1 second");
        expect(page.one("ol button[aria-expanded]")?.getAttribute("aria-expanded")).toBe("true");
        expect(page.all("ol li div button")).toHaveLength(4);
        yield* page.click(page.one("ol button[aria-expanded]"));
        expect(page.all("ol li div button")).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hides its icons from assistive technology, since the text beside each says what it is",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open([run(1), run(2), run(3), run(4)]);
        yield* page.click(page.one("ol button[aria-expanded]"));
        expect(page.all("svg").length).toBeGreaterThan(2);
        expect(page.all("svg:not([aria-hidden=true])")).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a bar for each of the newest executions, marks the failed one by shape and says why it failed",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open([
          run(1),
          run(2, { status: "failed", errorLine: "disk full" }),
          run(3),
        ]);
        const bars = page.all("[role=group] button");
        expect(bars).toHaveLength(3);
        expect(bars.map((bar) => bar.getAttribute("data-status"))).toStrictEqual([
          "succeeded",
          "failed",
          "succeeded",
        ]);
        expect(bars[1]?.getAttribute("aria-label")).toContain("disk full");
        yield* page.click(bars[1]);
        expect(page.text()).toContain("disk full");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the crons and when the next is due, and opens an execution in the place of the open one",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open([run(1)]);
        expect(page.text()).toContain("* * * * *");
        expect(page.text()).toContain("Next");
        yield* page.click(page.one("ol > li > button"));
        expect(pico.state.opened.at(-1)).toMatchObject({
          feature: "pico/automation-ui/execution",
          where: "beside",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the automations once on each connection, and for a cheap answer each second",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* open([run(1)]);
        yield* wait("5 seconds");
        expect(pico.state.calls.get("pico/automation/automations")).toBe(1);
        expect(pico.state.calls.get("pico/automation/get")).toBeGreaterThanOrEqual(5);
        yield* pico.restart;
        yield* wait("3 seconds");
        expect(pico.state.calls.get("pico/automation/automations")).toBe(2);
      }).pipe(Effect.scoped),
  );
});
