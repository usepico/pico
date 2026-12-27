// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Automations } from "@usepico/automation-ui/api";
import { picoDouble, settled, show, wait } from "../test/automation.ts";

const now = 1_700_000_000_000;
const minute = 60_000;

const summary = (id: string, automation: string, extra: object = {}) => ({
  id,
  automation,
  parent: null,
  label: null,
  status: "succeeded",
  errorLine: null,
  started: now - 5 * minute,
  ended: now - 4 * minute,
  ...extra,
});

describe("the list of automations", () => {
  it.effect("says how to add an automation while no plugin registers one", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      const page = yield* show(Automations, {}, pico.layer);
      yield* pico.overview([]);
      yield* settled();
      expect(page.text()).toContain("No automation yet");
      expect(page.text()).toContain("Automation.define");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "groups automations by plugin, shows when each is due, what runs now, and the last failure",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now);
        const pico = picoDouble();
        const page = yield* show(Automations, {}, pico.layer);
        const running = {
          ...summary("01RUN", "acme/ci/merge", {
            status: "running",
            ended: null,
            label: "#7 Add the cart",
            started: now - 2 * minute,
          }),
          doing: { _tag: "RunningStep", name: "wait for checks", since: now - minute },
        };
        yield* pico.overview([
          {
            automation: "acme/ci/check",
            next: now + 8 * minute + 30_000,
            running: [],
            last: summary("01A", "acme/ci/check"),
          },
          { automation: "acme/ci/merge", next: null, running: [running], last: null },
          {
            automation: "acme/ops/nightly",
            next: null,
            running: [],
            last: summary("01F", "acme/ops/nightly", { status: "failed", errorLine: "disk full" }),
          },
        ]);
        yield* settled();
        expect(
          page.all("section").map((section) => section.getAttribute("aria-label")),
        ).toStrictEqual(["acme/ci", "acme/ops"]);
        expect(page.texts("section:first-of-type li > button:first-child")).toStrictEqual([
          expect.stringContaining("check"),
          expect.stringContaining("merge"),
        ]);
        expect(page.text()).toContain("in 8m");
        expect(page.text()).toContain("#7 Add the cart");
        expect(page.text()).toContain("2m 0s");
        expect(page.text()).toMatch(/Failed \d\d:\d\d/);
        expect(page.text()).not.toContain("Failed\u00a0");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts the elapsed time of a running execution on its own, and opens an execution in the place of the open one",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now);
        const pico = picoDouble();
        const page = yield* show(Automations, {}, pico.layer);
        const running = {
          ...summary("01RUN", "acme/ci/merge", {
            status: "running",
            ended: null,
            label: "#7 Add the cart",
            started: now,
          }),
          doing: { _tag: "WaitingForSlot", group: "merge", since: now },
        };
        yield* pico.overview([
          { automation: "acme/ci/merge", next: null, running: [running], last: null },
        ]);
        yield* settled();
        expect(page.text()).toContain("0s");
        expect(page.one('[aria-label="Waiting in line"]')).toBeDefined();
        yield* wait("5 seconds");
        expect(page.text()).toContain("5s");
        yield* page.click(page.byText("button", "#7 Add the cart"));
        expect(pico.state.opened).toStrictEqual([
          {
            feature: "pico/automation-ui/execution",
            props: { execution: "01RUN" },
            where: "beside",
          },
        ]);
        yield* page.click(page.byText("button", "#7 Add the cart"), {
          metaKey: true,
          ctrlKey: false,
        });
        expect(pico.state.opened.at(-1)?.where).toBe("beside");
      }).pipe(Effect.scoped),
  );

  it.effect("asks pico nothing while it only lists the automations", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const pico = picoDouble();
      yield* show(Automations, {}, pico.layer);
      yield* wait("5 seconds");
      expect([...pico.state.calls.keys()]).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("marks the automation and the execution whose tab is open", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const pico = picoDouble(
        [],
        [
          { feature: "pico/automation-ui/automation", props: { automation: "acme/ci/merge" } },
          { feature: "pico/automation-ui/execution", props: { execution: "01RUN" } },
        ],
      );
      const page = yield* show(Automations, {}, pico.layer);
      const running = (id: string) => ({
        ...summary(id, "acme/ci/merge", {
          status: "running",
          ended: null,
          started: now,
          label: `#${id}`,
        }),
        doing: null,
      });
      yield* pico.overview([
        {
          automation: "acme/ci/merge",
          next: null,
          running: [running("01RUN"), running("01OTHER")],
          last: null,
        },
        { automation: "acme/ci/check", next: null, running: [], last: null },
      ]);
      yield* settled();
      expect(page.all("[aria-current]").map((each) => each.textContent)).toStrictEqual([
        expect.stringContaining("merge"),
        expect.stringContaining("#01RUN"),
      ]);
      expect(page.all("[aria-current]")).toHaveLength(2);
    }).pipe(Effect.scoped),
  );
  it.effect("keeps the failure of an automation in view while another execution of it runs", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const pico = picoDouble();
      const page = yield* show(Automations, {}, pico.layer);
      const running = {
        ...summary("01RUN", "acme/ops/nightly", { status: "running", ended: null, started: now }),
        doing: null,
      };
      yield* pico.overview([
        {
          automation: "acme/ops/nightly",
          next: null,
          running: [running],
          last: summary("01F", "acme/ops/nightly", { status: "failed", errorLine: "disk full" }),
        },
      ]);
      yield* settled();
      expect(page.text()).toMatch(/Failed \d\d:\d\d/);
      expect(page.one('[aria-label="Running"]')).toBeDefined();
      expect(page.one('[aria-label="Failed"]')).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("goes by the tabs of its own Space, not those of the others", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const pico = picoDouble(
        [],
        [],
        [
          { feature: "pico/automation-ui/automation", props: { automation: "acme/ci/merge" } },
          { feature: "pico/automation-ui/execution", props: { execution: "01RUN" } },
        ],
      );
      const page = yield* show(Automations, {}, pico.layer);
      const running = {
        ...summary("01RUN", "acme/ci/merge", { status: "running", ended: null, started: now }),
        doing: null,
      };
      yield* pico.overview([
        { automation: "acme/ci/merge", next: null, running: [running], last: null },
      ]);
      yield* settled();
      expect(page.all("[aria-current]")).toHaveLength(0);
      yield* page.click(page.one("[class*=liveRow]"));
      expect(pico.state.opened.at(-1)).toMatchObject({ where: "beside" });
    }).pipe(Effect.scoped),
  );
});
