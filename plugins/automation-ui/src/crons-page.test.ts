// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { AutomationPage } from "@usepico/automation-ui/api";
import { type Page, picoDouble, show, wait } from "../test/automation.ts";

const now = 1_700_000_000_000;
const minute = 60_000;
const name = "acme/ops/tick";

const registered = {
  name,
  description: "Does a small thing.",
  crons: ["* * * * *"],
  cronsOn: true,
  payload: { type: "object", properties: {} },
};

const overviewOf = (schedule: object) => [
  { automation: name, next: null, running: [], last: null, ...schedule },
];

const open = (schedule: object, shown = 1) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const pico = picoDouble([registered]);
    const pages = yield* Effect.all(
      Array.from({ length: shown }, () => show(AutomationPage, { automation: name }, pico.layer)),
    );
    yield* pico.executions(name, []);
    yield* pico.overview(overviewOf(schedule) as never);
    yield* wait("1 second");
    return { pico, pages, page: pages[0] as Page };
  });

const switchOf = (page: Page) => page.one("input[role=switch]") as HTMLInputElement | undefined;

const on = { crons: ["* * * * *"], cronsOn: true, next: now + minute };
const off = { crons: ["* * * * *"], cronsOn: false, next: null };

describe("the switch for the crons on the page of an automation", () => {
  it.effect(
    "is a switch with a name that shows what pico answers, and the next time while the crons are on",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(on);
        const box = switchOf(page);
        expect(box?.checked).toBe(true);
        expect(page.byText("label", "Scheduled runs")).toBeDefined();
        expect(page.text()).toContain("* * * * *");
        expect(page.text()).toContain("Next");
        expect(page.text()).not.toContain("Scheduled runs are off");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the expression while the crons are off, drops the next time and says they are off",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(off);
        expect(switchOf(page)?.checked).toBe(false);
        expect(page.text()).toContain("* * * * *");
        expect(page.text()).toContain("Scheduled runs are off");
        expect(page.text()).not.toContain("Next");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks pico to turn the crons off and on, and shows the state pico answers with, not the one it asked for",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(on);
        yield* page.toggle(switchOf(page));
        expect(pico.state.switches).toStrictEqual([{ automation: name, on: false }]);
        expect(switchOf(page)?.checked).toBe(true);
        yield* pico.overview(overviewOf(off) as never);
        yield* wait("1 second");
        expect(switchOf(page)?.checked).toBe(false);
        expect(page.text()).toContain("Scheduled runs are off");
        yield* page.toggle(switchOf(page));
        expect(pico.state.switches.at(-1)).toStrictEqual({ automation: name, on: true });
        yield* pico.overview(overviewOf(on) as never);
        yield* wait("1 second");
        expect(switchOf(page)?.checked).toBe(true);
        expect(page.text()).toContain("Next");
      }).pipe(Effect.scoped),
  );

  it.effect("follows a change that another window made, without a reload", () =>
    Effect.gen(function* () {
      const { pages, page, pico } = yield* open(on, 2);
      yield* page.toggle(switchOf(page));
      yield* pico.overview(overviewOf(off) as never);
      yield* wait("1 second");
      expect(pages.map((each) => switchOf(each)?.checked)).toStrictEqual([false, false]);
      expect(pages.map((each) => each.text().includes("Scheduled runs are off"))).toStrictEqual([
        true,
        true,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("has no switch when the automation has no crons", () =>
    Effect.gen(function* () {
      const { page } = yield* open({ crons: [], cronsOn: true, next: null });
      expect(switchOf(page)).toBeUndefined();
      expect(page.text()).toContain("Starts when a session, another automation or you ask for it");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says the schedule could not be read or is not known yet, and keeps the switch, when pico does not know the crons",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open({ crons: null, cronsOn: true, next: null });
        expect(page.text()).toContain("The schedule could not be read, or is not known yet");
        expect(page.all("svg > use").map((use) => use.getAttribute("href"))).toContain(
          "#pico-icon-clock",
        );
        expect(switchOf(page)).toBeDefined();
      }).pipe(Effect.scoped),
  );

  it.effect("does nothing while pico is not connected, as Start and Stop do", () =>
    Effect.gen(function* () {
      const { page, pico } = yield* open(on);
      pico.state.connected = false;
      yield* wait("3 seconds");
      expect(switchOf(page)?.getAttribute("aria-disabled")).toBe("true");
      yield* page.toggle(switchOf(page));
      expect(pico.state.calls.get("pico/automation/set-crons")).toBeUndefined();
      expect(switchOf(page)?.checked).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("shows why pico did not take the change", () =>
    Effect.gen(function* () {
      const { page, pico } = yield* open(on);
      pico.state.switchAnswer = () => Effect.succeed({ _tag: "NoAutomation" });
      yield* page.toggle(switchOf(page));
      expect(page.alerts()).toStrictEqual(["pico has no automation of this name any more."]);
    }).pipe(Effect.scoped),
  );
});
