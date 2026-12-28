// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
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
  cronsOn: true,
  payload: { type: "object", properties: {} },
};

const open = (executions: ReadonlyArray<object>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const pico = picoDouble([tick]);
    const page = yield* show(AutomationPage, { automation: name }, pico.layer);
    yield* pico.executions(name, executions as never);
    yield* pico.overview([
      {
        automation: name,
        crons: ["* * * * *"],
        cronsOn: true,
        next: now + minute,
        running: [],
        last: null,
      },
    ]);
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
    "tells when the next execution is due by its clock, or by its day when it is not today",
    () =>
      Effect.gen(function* () {
        const local = (day: number, hour: number, minute: number, month = 3) =>
          DateTime.toEpochMillis(
            DateTime.makeZonedUnsafe(
              { year: 2024, month, day, hour, minute },
              { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
            ),
          );
        const today = local(15, 9, 30);
        const nextAt = (next: number) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(today);
            const pico = picoDouble([tick]);
            const page = yield* show(AutomationPage, { automation: name }, pico.layer);
            yield* pico.executions(name, []);
            yield* pico.overview([
              {
                automation: name,
                crons: ["* * * * *"],
                cronsOn: true,
                next,
                running: [],
                last: null,
              },
            ]);
            yield* wait("1 second");
            return page.one("[class*=meta] b")?.parentElement?.textContent;
          });
        expect(yield* nextAt(today + 30_000)).toBe("Next 09:30 (in <1m)");
        expect(yield* nextAt(today + 8 * 60_000 + 59_000)).toBe("Next 09:38 (in 8m)");
        expect(yield* nextAt(local(15, 23, 0))).toBe("Next 23:00 (at 23:00)");
        expect(yield* nextAt(local(16, 3, 0))).toBe("Next Tomorrow 03:00 (Tomorrow 03:00)");
        expect(yield* nextAt(local(20, 7, 0))).toBe("Next Mar 20 07:00 (Mar 20 07:00)");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the automations once on each connection, and for a cheap answer twice a second",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* open([run(1)]);
        yield* wait("5 seconds");
        expect(pico.state.calls.get("pico/automation/automations")).toBe(1);
        expect(pico.state.calls.get("pico/automation/get")).toBeGreaterThanOrEqual(10);
        yield* pico.restart;
        yield* wait("3 seconds");
        expect(pico.state.calls.get("pico/automation/automations")).toBe(2);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "keeps the buttons of its folded lines when the oldest execution leaves the list and a new one comes",
    () =>
      Effect.gen(function* () {
        const failed = (n: number) => run(n, { status: "failed", errorLine: "disk full" });
        const quiet = (from: number) => [run(from), run(from + 1), run(from + 2)];
        const { page, pico } = yield* open([...quiet(1), failed(4), ...quiet(5), run(8)]);
        const folds = () => page.all("ol button[aria-expanded]");
        expect(folds()).toHaveLength(2);
        const [top, lower] = folds();
        yield* pico.executions(name, [run(0), ...quiet(1), failed(4), ...quiet(5)] as never);
        yield* wait("1 second");
        expect(folds()).toHaveLength(2);
        expect(folds()[0]).toBe(top);
        expect(folds()[1]).toBe(lower);
        yield* pico.executions(name, [
          { ...run(0), id: "01HAND" },
          run(0),
          ...quiet(1),
          failed(4),
          ...quiet(5),
        ] as never);
        yield* wait("1 second");
        expect(folds()).toHaveLength(2);
        expect(folds()[0]).toBe(top);
        expect(folds()[1]).toBe(lower);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "holds what pico sends while a press on a button is under way, and shows it at the release, a cancel or a lost focus",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open([run(1), run(2)]);
        const rows = () => page.all("ol > li > button");
        const fire = (type: string, target: EventTarget = rows()[0] as HTMLElement) =>
          Effect.suspend(() => {
            target.dispatchEvent(new Event(type, { bubbles: true }));
            return wait("1 second");
          });
        const hand = { ...run(0), id: "01HAND" };
        const before = rows()[0];
        for (const end of ["click", "pointercancel", "blur"]) {
          yield* fire("pointerdown");
          yield* pico.executions(name, [hand, run(1), run(2)] as never);
          yield* wait("1 second");
          expect(rows()).toHaveLength(2);
          expect(rows()[0]).toBe(before);
          yield* fire(end, end === "blur" ? (globalThis as unknown as EventTarget) : before);
          expect(rows()).toHaveLength(3);
          yield* pico.executions(name, [run(1), run(2)] as never);
          yield* wait("1 second");
          expect(rows()).toHaveLength(2);
        }
        yield* fire("pointerdown", page.element.querySelector("p") as unknown as HTMLElement);
        yield* pico.executions(name, [hand, run(1), run(2)] as never);
        yield* wait("1 second");
        expect(rows()).toHaveLength(3);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "keeps holding while the button is still down after ten seconds, and shows what came at a move with no button down",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open([run(1), run(2)]);
        const rows = () => page.all("ol > li > button");
        const hand = { ...run(0), id: "01HAND" };
        const target = rows()[0] as HTMLElement;
        target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        yield* pico.executions(name, [hand, run(1), run(2)] as never);
        yield* wait("10 seconds");
        const move = (buttons: number) =>
          Effect.suspend(() => {
            target.dispatchEvent(
              Object.assign(new Event("pointermove", { bubbles: true }), { buttons }),
            );
            return wait("1 second");
          });
        yield* move(1);
        expect(rows()).toHaveLength(2);
        yield* move(0);
        expect(rows()).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect("holds the notice that pico is away while a press is under way", () =>
    Effect.gen(function* () {
      const { page, pico } = yield* open([run(1)]);
      const target = page.all("ol > li > button")[0] as HTMLElement;
      target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      pico.state.connected = false;
      yield* wait("3 seconds");
      expect(page.text()).not.toContain("pico is not connected");
      target.dispatchEvent(new Event("click", { bubbles: true }));
      yield* wait("1 second");
      expect(page.text()).toContain("pico is not connected");
    }).pipe(Effect.scoped),
  );
});
