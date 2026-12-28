// Fixtures of the tests of the page of an execution.
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ExecutionPage } from "@usepico/automation-ui/api";
import { type Page, picoDouble, settled, show, wait } from "./automation.ts";

export const now = 1_700_000_000_000;
export const minute = 60_000;
export const id = "01EXEC";

export const step = (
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

export const state = (extra: object = {}) => ({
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

export const line = (seq: number, at: number, text: string, stepName: string | null = null) => ({
  seq,
  at,
  level: "Info" as const,
  step: stepName,
  attempt: stepName === null ? null : 1,
  text,
});

export const merge = {
  name: "acme/ci/merge",
  description: "Merges.",
  crons: [],
  cronsOn: true,
  payload: { type: "object", properties: {} },
};

export const longLog = (count: number) =>
  Array.from({ length: count }, (_, k) => line(k + 1, now - 13 * minute + k * 10, `line ${k + 1}`));

// The log's box, with the size a browser would give it, so that scrolling it means something.
export const scrollable = (page: Page) =>
  Effect.gen(function* () {
    const log = page.one("ol[aria-label=Log]");
    if (log === undefined) return yield* Effect.die("no log");
    Object.defineProperty(log, "scrollHeight", { get: () => 1000 });
    Object.defineProperty(log, "clientHeight", { get: () => 100 });
    return log;
  });

export const scrolledTo = (log: HTMLElement, top: number) =>
  Effect.suspend(() => {
    log.scrollTop = top;
    log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("scroll"));
    return settled();
  });

export const open = (follow: unknown, lines: ReadonlyArray<object> = [], registered = [merge]) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const pico = picoDouble(registered);
    const page = yield* show(ExecutionPage, { execution: id }, pico.layer);
    yield* pico.follow(id, follow as never);
    yield* pico.lines(id, lines as never);
    yield* wait("1 second");
    return { pico, page };
  });
