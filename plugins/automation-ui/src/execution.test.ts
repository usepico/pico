// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ExecutionPage } from "@usepico/automation-ui/api";
import { type Page, picoDouble, settled, show, wait } from "../test/automation.ts";

const now = 1_700_000_000_000;
const minute = 60_000;
const id = "01EXEC";

const step = (
  name: string,
  attempt: number,
  status: string,
  started: number,
  ended: number | null,
  extra: object = {},
) => ({
  name,
  attempt,
  status,
  result: null,
  error: null,
  started,
  ended,
  ...extra,
});

const state = (extra: object = {}) => ({
  id,
  automation: "acme/ci/merge",
  parent: null,
  label: "#7 Add the cart",
  status: "succeeded",
  errorLine: null,
  started: now - 13 * minute,
  ended: now,
  result: { merged: "b77" },
  error: null,
  payload: { repo: "acme/shop", pr: 7 },
  steps: [
    step("start", 1, "succeeded", now - 13 * minute, now - 13 * minute + 1000),
    step("wait for slot merge", 1, "succeeded", now - 13 * minute + 1000, now - 9 * minute),
    step("push", 1, "failed", now - 9 * minute, now - 9 * minute + 3000, { error: "refused 1" }),
    step("push", 2, "succeeded", now - 9 * minute + 4000, now - 9 * minute + 7000, {
      result: "ok",
    }),
    step("wait for checks", 1, "succeeded", now - 6 * minute, now - 3 * minute, {
      result: "passed",
    }),
  ],
  slots: [],
  startedBy: null,
  children: [
    {
      id: "01CHILD",
      automation: "acme/ci/tests",
      parent: id,
      label: null,
      status: "succeeded",
      errorLine: null,
      started: now - 9 * minute + 10_000,
      ended: now - 6 * minute,
    },
  ],
  holders: [],
  ...extra,
});

const line = (seq: number, at: number, text: string, stepName: string | null = null) => ({
  seq,
  at,
  level: "Info" as const,
  step: stepName,
  attempt: stepName === null ? null : 1,
  text,
});

const merge = {
  name: "acme/ci/merge",
  description: "Merges.",
  crons: [],
  payload: { type: "object", properties: {} },
};

const longLog = (count: number) =>
  Array.from({ length: count }, (_, k) => line(k + 1, now - 13 * minute + k * 10, `line ${k + 1}`));

// The log's box, with the size a browser would give it, so that scrolling it means something.
const scrollable = (page: Page) =>
  Effect.gen(function* () {
    const log = page.one("ol[aria-label=Log]");
    if (log === undefined) return yield* Effect.die("no log");
    Object.defineProperty(log, "scrollHeight", { get: () => 1000 });
    Object.defineProperty(log, "clientHeight", { get: () => 100 });
    return log;
  });

const scrolledTo = (log: HTMLElement, top: number) =>
  Effect.suspend(() => {
    log.scrollTop = top;
    log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("scroll"));
    return settled();
  });

const open = (follow: unknown, lines: ReadonlyArray<object> = [], registered = [merge]) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const pico = picoDouble(registered);
    const page = yield* show(ExecutionPage, { execution: id }, pico.layer);
    yield* pico.follow(id, follow as never);
    yield* pico.lines(id, lines as never);
    yield* wait("1 second");
    return { pico, page };
  });

describe("the page of an execution", () => {
  it.effect(
    "draws a row for each step with its attempts and one for the child, and the child's row opens the child",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(state());
        const rows = page
          .all("section button")
          .map((row) =>
            (row.getAttribute("aria-label") ?? row.getAttribute("title") ?? "").replace(
              /\s+/g,
              " ",
            ),
          );
        expect(rows).toHaveLength(5);
        expect(page.texts("section button em")).toContain("3m 0s");
        expect(rows[2]).toContain("push, Succeeded, 2 attempts");
        expect(page.texts("section button [class*=attempts]").join(" ")).toContain("×2");
        yield* page.click(page.one('section button[title^="Open "]'));
        expect(pico.state.opened).toStrictEqual([
          {
            feature: "pico/automation-ui/execution",
            props: { execution: "01CHILD" },
            where: "replace",
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows only the lines and the result of a picked step, and all again after one press",
    () =>
      Effect.gen(function* () {
        const lines = [
          line(1, now - 13 * minute, "begin", "start"),
          line(2, now - 9 * minute + 5000, "pushed", "push"),
          line(3, now - 4 * minute, "checked", "wait for checks"),
        ];
        const { page } = yield* open(state(), lines);
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
          "begin",
          "pushed",
          "checked",
        ]);
        yield* page.click(page.one('button[aria-label^="push,"]'));
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual(["pushed"]);
        expect(page.text()).toContain("Result of “push”");
        yield* page.click(page.one('button[aria-label^="push,"]'));
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
          "begin",
          "pushed",
          "checked",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks the log line that was logged at the time of a line the pointer is on, and none after it leaves",
    () =>
      Effect.gen(function* () {
        const lines = [line(1, now - 13 * minute, "begin"), line(2, now - 4 * minute, "checked")];
        const { page } = yield* open(state(), lines);
        const rows = page.all("ol[aria-label=Log] li");
        rows[1]?.dispatchEvent(
          new (globalThis as never as { PointerEvent: typeof PointerEvent }).PointerEvent(
            "pointerenter",
            { bubbles: true },
          ),
        );
        yield* settled();
        expect(
          page.all("ol[aria-label=Log] li").map((row) => row.className.includes("marked")),
        ).toStrictEqual([false, true]);
        expect(page.text()).toContain("9m 0s");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks once more before it stops an execution, and forgets the first press after a while",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(state({ status: "running", ended: null }));
        const stop = () =>
          page
            .all("button")
            .find((button) => /^(Stop|Press again to stop)$/.test(button.textContent ?? ""));
        yield* page.click(stop());
        expect(stop()?.textContent).toBe("Press again to stop");
        expect(pico.state.interrupts).toStrictEqual([]);
        yield* wait("5 seconds");
        expect(stop()?.textContent).toBe("Stop");
        yield* page.click(stop());
        yield* page.click(stop());
        expect(pico.state.interrupts).toStrictEqual([id]);
      }).pipe(Effect.scoped),
  );

  it.effect("says an execution is not there when no execution has its id", () =>
    Effect.gen(function* () {
      const gone = yield* open(null);
      expect(gone.page.text()).toContain("This execution is not there");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "offers Start again for a registered automation, not for one that is gone, and names why a failed execution failed",
    () =>
      Effect.gen(function* () {
        const failed = { status: "failed", error: "disk full\n<b>x</b>", errorLine: "disk full" };
        const first = yield* open(state(failed));
        expect(first.page.text()).toContain("Start again");
        // push failed once and then succeeded: it is not what failed.
        expect(first.page.text()).not.toContain("At the step");
        expect(first.page.one("p[class*=errorText]")?.children).toHaveLength(0);
        expect(first.page.one("p[class*=errorText]")?.textContent).toBe("disk full\n<b>x</b>");
        yield* first.page.click(first.page.byText("button", "Start again"));
        expect(first.pico.state.opened.at(-1)).toMatchObject({
          feature: "pico/automation-ui/automation",
          props: { automation: "acme/ci/merge" },
          where: "reuse",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("names the step whose last attempt failed, and the child that failed beside it", () =>
    Effect.gen(function* () {
      const steps = [
        step("push", 1, "failed", now - 9 * minute, now - 9 * minute + 3000, { error: "refused" }),
        step("push", 2, "failed", now - 9 * minute + 4000, now - 9 * minute + 7000, {
          error: "refused",
        }),
      ];
      const { page } = yield* open(
        state({
          status: "failed",
          error: "refused",
          errorLine: "refused",
          steps,
          children: [{ ...state().children[0], status: "failed", errorLine: "boom" }],
        }),
      );
      expect(page.text()).toContain("At the step “push”, after 2 attempts");
      expect(page.text()).toContain("In the execution it started");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the execution that started this one by its own time, not this one's, or by its automation when none is known",
    () =>
      Effect.gen(function* () {
        const named = (startedBy: object) =>
          open(state({ startedBy, started: now - 2 * minute })).pipe(
            Effect.map(({ page }) => page.text()),
          );
        const made = now - 90 * minute;
        const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        const head = Array.from({ length: 10 }, (_, at) =>
          alphabet.charAt(Math.floor(made / 32 ** (9 - at)) % 32),
        ).join("");
        const byUlid = yield* named({
          id: `${head}${"0".repeat(16)}`,
          automation: "acme/ci/check",
          label: null,
        });
        const at = new Date(made);
        const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
        expect(byUlid).toMatch(new RegExp(`started by Started (Yesterday )?${clock}`, "u"));
        const unknown = yield* named({ id: "child-key", automation: "acme/ci/check", label: null });
        expect(unknown).toContain("started by check");
        expect(unknown).not.toMatch(/started by Started/u);
      }).pipe(Effect.scoped),
  );

  it.effect("does not offer Start again for an execution whose automation is not registered", () =>
    Effect.gen(function* () {
      const { page } = yield* open(state(), [], []);
      expect(page.text()).not.toContain("Start again");
    }).pipe(Effect.scoped),
  );

  it.effect("draws the newest lines of a long log, and the earlier ones when asked", () =>
    Effect.gen(function* () {
      const { page } = yield* open(state(), longLog(1000));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(300);
      expect(page.text()).toContain("700 earlier lines are not drawn");
      yield* page.click(page.byText("button", "Show earlier lines"));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(800);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never draws more than 2,000 lines however often earlier lines are asked for, and the same for newer ones",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(6000));
        const rows = () => page.all("ol[aria-label=Log] li").length;
        while (page.byText("button", "Show earlier lines") !== undefined)
          yield* page.click(page.byText("button", "Show earlier lines"));
        expect(rows()).toBe(2000);
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")[0]).toBe("line 1");
        while (page.byText("button", "Show newer lines") !== undefined)
          yield* page.click(page.byText("button", "Show newer lines"));
        expect(rows()).toBe(2000);
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)").at(-1)).toBe("line 6000");
      }).pipe(Effect.scoped),
  );

  it.effect("follows the newest line only while the log is at its end", () =>
    Effect.gen(function* () {
      const { page, pico } = yield* open(state({ status: "running", ended: null }), longLog(3));
      const log = yield* scrollable(page);
      const texts = () => page.texts("ol[aria-label=Log] li span:nth-of-type(1)");
      expect(log.dataset["follow"]).toBe("true");
      yield* scrolledTo(log, 200);
      expect(log.dataset["follow"]).toBe("false");
      yield* pico.lines(id, longLog(4));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(200);
      expect(texts()).toStrictEqual(["line 1", "line 2", "line 3"]);
      yield* scrolledTo(log, 900);
      expect(log.dataset["follow"]).toBe("true");
      expect(texts()).toStrictEqual(["line 1", "line 2", "line 3", "line 4"]);
      yield* pico.lines(id, longLog(5));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(1000);
      expect(texts().at(-1)).toBe("line 5");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the lines a reader scrolled up to where they are while new lines come, and offers the newer ones",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(
          state({ status: "running", ended: null }),
          longLog(1000),
        );
        const log = yield* scrollable(page);
        const texts = () => page.texts("ol[aria-label=Log] li span:nth-of-type(1)");
        const before = texts();
        expect(before[0]).toBe("line 701");
        yield* scrolledTo(log, 100);
        yield* pico.lines(id, longLog(1400));
        yield* wait("1 second");
        expect(texts()).toStrictEqual(before);
        expect(log.dataset["follow"]).toBe("false");
        expect(page.text()).toContain("400 newer lines are not drawn");
        yield* page.click(page.byText("button", "Show newer lines"));
        expect(texts()).toHaveLength(700);
        expect(texts()[0]).toBe("line 701");
        yield* page.click(page.byText("button", "Follow the newest line"));
        expect(texts()).toHaveLength(300);
        expect(texts().at(-1)).toBe("line 1400");
        expect(log.dataset["follow"]).toBe("true");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a line of the log box when the log gets the focus, so that the arrow keys go on from it",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(1000));
        const log = yield* scrollable(page);
        const marked = () =>
          page.all("ol[aria-label=Log] li").filter((row) => row.className.includes("marked"));
        expect(marked()).toHaveLength(0);
        yield* Effect.sync(() =>
          log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("focus")),
        );
        yield* settled();
        expect(marked()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "adds 500 newer lines when the reader reaches the end of what is drawn, and follows once the newest is within 500",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(
          state({ status: "running", ended: null }),
          longLog(1000),
        );
        const log = yield* scrollable(page);
        const rows = () => page.all("ol[aria-label=Log] li").length;
        yield* scrolledTo(log, 100);
        yield* pico.lines(id, longLog(1700));
        yield* wait("1 second");
        expect(rows()).toBe(300);
        yield* scrolledTo(log, 900);
        expect(rows()).toBe(800);
        expect(log.dataset["follow"]).toBe("false");
        yield* scrolledTo(log, 100);
        yield* scrolledTo(log, 900);
        expect(log.dataset["follow"]).toBe("true");
        expect(rows()).toBe(300);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a bounded stretch around the time the pointer is on, however long the log is",
    () =>
      Effect.gen(function* () {
        const lines = longLog(20_000);
        const { page } = yield* open(state(), lines);
        const lane = page.one("[class*=underLanes]");
        if (lane === undefined) return yield* Effect.die("no timeline");
        lane.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
        const rows = page.one("[class*=rows]");
        const pointer = (type: string, x: number) =>
          Effect.suspend(() => {
            rows?.dispatchEvent(
              new (globalThis as never as { PointerEvent: typeof PointerEvent }).PointerEvent(
                type,
                {
                  bubbles: true,
                  clientX: x,
                },
              ),
            );
            return settled();
          });
        yield* pointer("pointerenter", 0);
        const drawn = new Array<number>();
        for (let x = 1000; x >= 0; x -= 50) {
          yield* pointer("pointermove", x);
          drawn.push(page.all("ol[aria-label=Log] li").length);
        }
        expect(Math.max(...drawn)).toBeLessThanOrEqual(300);
        const first = page.texts("ol[aria-label=Log] li span:nth-of-type(1)")[0];
        expect(Number(first?.replace("line ", ""))).toBeLessThan(1000);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves the marked line with the arrow keys, Home and End, and the timeline with it",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(1000));
        const log = yield* scrollable(page);
        const marked = () =>
          page
            .all("ol[aria-label=Log] li")
            .filter((row) => row.className.includes("marked"))
            .map((row) => row.querySelector("span")?.textContent);
        const pressed = new Array<boolean>();
        const press = (key: string) =>
          Effect.suspend(() => {
            const event = new (
              globalThis as never as { KeyboardEvent: typeof KeyboardEvent }
            ).KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            log.dispatchEvent(event);
            pressed.push(event.defaultPrevented);
            return settled();
          });
        expect(marked()).toStrictEqual([]);
        yield* press("ArrowDown");
        expect(marked()).toStrictEqual(["line 701"]);
        yield* press("ArrowDown");
        expect(marked()).toStrictEqual(["line 702"]);
        yield* press("ArrowUp");
        yield* press("ArrowUp");
        expect(marked()).toStrictEqual(["line 700"]);
        expect(page.one("[class*=chip]")).toBeDefined();
        yield* Effect.sync(() => {
          log.scrollTop = 500;
        });
        yield* press("Home");
        expect(marked()).toStrictEqual(["line 1"]);
        // The first line is brought into view, though it was not in the box when Home was pressed.
        expect(log.scrollTop).toBeLessThanOrEqual(0);
        expect(page.all("ol[aria-label=Log] li").length).toBeLessThanOrEqual(300);
        yield* press("End");
        expect(marked()).toStrictEqual(["line 1000"]);
        expect(log.dataset["follow"]).toBe("true");
        // The log does not scroll by itself as well.
        expect(pressed).toStrictEqual([true, true, true, true, true, true]);
        yield* Effect.sync(() =>
          log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("blur")),
        );
        yield* settled();
        expect(marked()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no line twice when the connection came back before the page noticed it was gone",
    () =>
      Effect.gen(function* () {
        const lines = (n: number) =>
          Array.from({ length: n }, (_, k) => line(k + 1, now - minute + k, `line ${k + 1}`));
        const { page, pico } = yield* open(state({ status: "running", ended: null }), lines(3));
        yield* pico.restartFor("100 millis");
        yield* wait("3 seconds");
        yield* pico.lines(id, lines(5));
        yield* wait("1 second");
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
          "line 1",
          "line 2",
          "line 3",
          "line 4",
          "line 5",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("goes on with the lines after pico restarted, without any of them twice", () =>
    Effect.gen(function* () {
      const lines = (n: number) =>
        Array.from({ length: n }, (_, k) => line(k + 1, now - minute + k, `line ${k + 1}`));
      const { page, pico } = yield* open(state({ status: "running", ended: null }), lines(3));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(3);
      yield* pico.restart;
      yield* wait("3 seconds");
      expect(pico.state.tails).toStrictEqual([0, 3]);
      yield* pico.lines(id, lines(5));
      yield* wait("1 second");
      expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
        "line 1",
        "line 2",
        "line 3",
        "line 4",
        "line 5",
      ]);
    }).pipe(Effect.scoped),
  );
  it.effect(
    "draws the timeline up to the newest time an item carries, though the page's clock is up to a second behind it",
    () =>
      Effect.gen(function* () {
        // The page's clock is a few seconds after now at most; the item says a step began 10 seconds after now.
        const { page } = yield* open(
          state({
            status: "running",
            ended: null,
            started: now - 4000,
            steps: [
              step("start", 1, "succeeded", now - 4000, now - 3000),
              step("late", 1, "running", now + 10_000, null),
            ],
            children: [],
          }),
        );
        const width = Number.parseFloat(
          page.one('section button[aria-label^="start,"] [class*=lane] i')?.style.width ?? "NaN",
        );
        // 1 second of the 14 seconds the execution is known to have run.
        expect(width).toBeCloseTo(7.14, 1);
      }).pipe(Effect.scoped),
  );

  it.effect("draws a long wait short and says how long it was, and a short wait as it is", () =>
    Effect.gen(function* () {
      const waiting = (wait: number) => {
        // A step of a minute, a wait, and a step of 3 minutes.
        const start = now - 20 * minute;
        return state({
          started: start,
          ended: start + 4 * minute + wait,
          steps: [
            step("one", 1, "succeeded", start, start + minute),
            step("wait for slot merge", 1, "succeeded", start + minute, start + minute + wait),
            step("two", 1, "succeeded", start + minute + wait, start + 4 * minute + wait),
          ],
          children: [],
        });
      };
      const long = yield* open(waiting(4 * minute));
      const width = (page: Page, name: string) =>
        Number.parseFloat(
          page.one(`section button[aria-label^="${name},"] [class*=lane] i`)?.style.width ?? "NaN",
        );
      expect(width(long.page, "wait for slot merge")).toBeLessThan(15);
      expect(long.page.texts("[class*=ticks] span")).toContain("4m 0s");
      const short = yield* open(waiting(5000));
      expect(width(short.page, "wait for slot merge")).toBeGreaterThan(1);
      expect(short.page.texts("[class*=ticks] span")).not.toContain("5s");
      expect(width(short.page, "two")).toBeGreaterThan(width(short.page, "one"));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names a time of today by its clock and any other day by its day, also of another year",
    () =>
      Effect.gen(function* () {
        const local = (year: number, month: number, day: number, hour: number, minute: number) =>
          DateTime.toEpochMillis(
            DateTime.makeZonedUnsafe(
              { year, month, day, hour, minute },
              { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
            ),
          );
        const today = local(2024, 3, 15, 9, 30);
        const startedAt = (started: number) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(today);
            const pico = picoDouble([merge]);
            const page = yield* show(ExecutionPage, { execution: id }, pico.layer);
            yield* pico.follow(
              id,
              state({
                started,
                ended: started + 1000,
                label: null,
                steps: [],
                children: [],
              }) as never,
            );
            yield* pico.lines(id, []);
            yield* wait("1 second");
            return page.texts("[class*=meta] > span")[2];
          });
        expect(yield* startedAt(local(2024, 3, 15, 8, 5))).toBe("08:05");
        expect(yield* startedAt(local(2024, 3, 14, 23, 59))).toBe("Yesterday 23:59");
        expect(yield* startedAt(local(2024, 3, 1, 7, 0))).toBe("Mar 1 07:00");
        expect(yield* startedAt(local(2023, 12, 30, 7, 0))).toBe("2023 Dec 30 07:00");
      }).pipe(Effect.scoped),
  );

  it.effect("writes how long it ran to the second below an hour and to the minute above it", () =>
    Effect.gen(function* () {
      const ranFor = (ms: number) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(now);
          const pico = picoDouble([merge]);
          const page = yield* show(ExecutionPage, { execution: id }, pico.layer);
          yield* pico.follow(
            id,
            state({ started: now - ms, ended: now, steps: [], children: [] }) as never,
          );
          yield* pico.lines(id, [line(1, now - ms + 4500, "a"), line(2, now - ms + 61_000, "b")]);
          yield* wait("1 second");
          return [
            page.texts("[class*=meta] > span")[1],
            ...page.texts("ol[aria-label=Log] li time"),
          ];
        });
      expect(yield* ranFor(70_000)).toStrictEqual(["1m 10s", "4.5s", "1m 1s"]);
      expect((yield* ranFor(59_999))[0]).toBe("59s");
      expect((yield* ranFor(3_600_000))[0]).toBe("1h");
      expect((yield* ranFor(3_719_000))[0]).toBe("1h 1m");
    }).pipe(Effect.scoped),
  );
});
