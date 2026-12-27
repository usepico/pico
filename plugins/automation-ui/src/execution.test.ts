// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ExecutionPage } from "@usepico/automation-ui/api";
import { picoDouble, settled, show, wait } from "../test/automation.ts";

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
      const lines = Array.from({ length: 1000 }, (_, n) =>
        line(n + 1, now - 13 * minute + n, `line ${n}`),
      );
      const { page } = yield* open(state(), lines);
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(300);
      expect(page.text()).toContain("700 earlier lines are not drawn");
      yield* page.click(page.byText("button", "Show earlier lines"));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(800);
    }).pipe(Effect.scoped),
  );

  it.effect("follows the newest line only while the log is scrolled to its end", () =>
    Effect.gen(function* () {
      const lines = (n: number) =>
        Array.from({ length: n }, (_, k) => line(k + 1, now - minute + k, `line ${k + 1}`));
      const { page, pico } = yield* open(state({ status: "running", ended: null }), lines(3));
      const log = page.one("ol[aria-label=Log]");
      if (log === undefined) return yield* Effect.die("no log");
      Object.defineProperty(log, "scrollHeight", { get: () => 1000 });
      Object.defineProperty(log, "clientHeight", { get: () => 100 });
      const scrolledTo = (top: number) => {
        log.scrollTop = top;
        log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("scroll"));
      };
      scrolledTo(200);
      yield* pico.lines(id, lines(4));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(200);
      scrolledTo(900);
      yield* pico.lines(id, lines(5));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(1000);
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
      expect(pico.state.tails.at(-1)).toBe(3);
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
});
