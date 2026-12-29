// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ExecutionPage } from "@usepico/automation-ui/api";
import { type Page, picoDouble, settled, show, wait } from "../test/automation.ts";

import { id, line, merge, minute, now, open, state, step } from "../test/execution.ts";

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
        expect(first.page.all("svg > use").map((use) => use.getAttribute("href"))).toContain(
          "#pico-icon-rotate-ccw",
        );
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
