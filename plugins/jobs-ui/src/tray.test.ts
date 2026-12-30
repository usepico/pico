// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  alertText,
  buttonNamed,
  click,
  commandText,
  daemonDouble,
  job,
  jobId,
  lineButton,
  open,
  pageCovered,
  rows,
  settled,
  summaryOf,
  tabShown,
  windowShown,
  tailText,
  widthOf,
} from "../test/tray.ts";

const shell = (n: number, title: string) => job(n, "pico/shell", title);
const child = (n: number, title: string) => job(n, "pico/sessions", title);

describe("the tray", () => {
  it.effect(
    "shows nothing while no job runs, takes no room, and shows each running job with its name",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* settled(() => element.querySelector("[data-message-field]") !== null);
        expect(rows(element)).toStrictEqual([]);
        expect(element.querySelector("section[aria-label='Running jobs']")).toBeNull();
        yield* double.show([job(1, "pico/shell", "Run the slow test suite", "done")]);
        yield* settled(() => false);
        expect(rows(element)).toStrictEqual([]);
        yield* double.show([shell(2, "Run the slow test suite")]);
        yield* settled(() => rows(element).length === 1);
        expect(rows(element)).toMatchObject([
          { name: "Run the slow test suite", expanded: "false" },
        ]);
        yield* double.show([]);
        yield* settled(() => rows(element).length === 0);
        expect(element.querySelector("section[aria-label='Running jobs']")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("counts up the time a job has run, in the format of the conversation's durations", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* TestClock.adjust("59 seconds");
      yield* double.show([shell(1, "Run the slow test suite")]);
      yield* settled(() => rows(element).length === 1);
      expect(rows(element)[0]?.time).toBe("59s");
      yield* TestClock.adjust("1 second");
      yield* settled(() => rows(element)[0]?.time === "1m 0s");
      expect(rows(element)[0]?.time).toBe("1m 0s");
      yield* TestClock.adjust("2 minutes");
      yield* settled(() => rows(element)[0]?.time === "3m 0s");
      expect(rows(element)[0]?.time).toBe("3m 0s");
    }).pipe(Effect.scoped),
  );
});

describe("a shell row", () => {
  it.effect(
    "holds no subscription while closed, subscribes when it opens with the command and the lines as they come, and ends the subscription when it closes",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* double.show([shell(1, "Run the slow test suite")]);
        yield* settled(() => rows(element).length === 1);
        yield* settled(() => false);
        expect(double.tailsOpened).toStrictEqual([]);
        expect(tailText(element)).toStrictEqual([]);
        click(lineButton(element, "Run the slow test suite"));
        yield* settled(() => double.tails().length === 1);
        expect(tailText(element)).toStrictEqual(["Loading…"]);
        expect(rows(element)[0]?.expanded).toBe("true");
        yield* double.feed(jobId(1), {
          command: "cd harbor && bun run test:large",
          lines: ["a", "b"],
        });
        yield* settled(() => tailText(element).length === 2);
        expect(commandText(element)).toBe("cd harbor && bun run test:large");
        expect(tailText(element)).toStrictEqual(["a", "b"]);
        expect(element.querySelector("[aria-label='Command']")?.getAttribute("tabindex")).toBe("0");
        expect(element.querySelector("[aria-label='Latest output']")?.getAttribute("role")).toBe(
          "group",
        );
        yield* double.feed(jobId(1), { lines: ["b", "c"] });
        yield* settled(() => tailText(element)[1] === "c");
        expect(commandText(element)).toBe("cd harbor && bun run test:large");
        click(lineButton(element, "Run the slow test suite"));
        yield* settled(() => double.tails().length === 0);
        expect(tailText(element)).toStrictEqual([]);
        expect(double.tailsOpened).toStrictEqual([jobId(1)]);
      }).pipe(Effect.scoped),
  );

  for (const [cause, hide, show] of [
    ["a tab or Space hides it", tabShown, tabShown],
    [
      "another page covers it",
      (element: Parameters<typeof pageCovered>[0], shown: boolean) => pageCovered(element, !shown),
      (element: Parameters<typeof pageCovered>[0], shown: boolean) => pageCovered(element, !shown),
    ],
    [
      "the window is hidden",
      (_: unknown, shown: boolean) => windowShown(shown),
      (_: unknown, shown: boolean) => windowShown(shown),
    ],
  ] as const)
    it.effect(
      `ends the subscription while ${cause}, keeps the row open with its lines, and follows again, with the newest lines, when it is shown`,
      () =>
        Effect.gen(function* () {
          const double = yield* daemonDouble;
          const element = yield* open(double);
          yield* double.show([shell(1, "Run the slow test suite")]);
          yield* settled(() => rows(element).length === 1);
          click(lineButton(element, "Run the slow test suite"));
          yield* settled(() => double.tails().length === 1);
          yield* double.feed(jobId(1), { command: "bun test", lines: ["tick 1", "tick 2"] });
          yield* settled(() => tailText(element).length === 2);
          yield* hide(element, false);
          yield* settled(() => double.tails().length === 0);
          expect(rows(element)[0]?.expanded).toBe("true");
          expect(tailText(element)).toStrictEqual(["tick 1", "tick 2"]);
          yield* show(element, true);
          yield* settled(() => double.tails().length === 1);
          expect(double.tailsOpened).toStrictEqual([jobId(1), jobId(1)]);
          yield* double.feed(jobId(1), { command: "bun test", lines: ["tick 9", "tick 10"] });
          yield* settled(() => tailText(element)[1] === "tick 10");
          expect(rows(element)[0]?.expanded).toBe("true");
        }).pipe(Effect.scoped),
    );

  it.effect("says so when the command printed nothing", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([shell(1, "Wait for the server")]);
      yield* settled(() => rows(element).length === 1);
      click(lineButton(element, "Wait for the server"));
      yield* settled(() => double.tails().length === 1);
      yield* double.feed(jobId(1), { command: "sleep 600", lines: [] });
      yield* settled(() => tailText(element)[0] === "No output yet");
      expect(tailText(element)).toStrictEqual(["No output yet"]);
    }).pipe(Effect.scoped),
  );

  it.effect("ends the subscription when the job ends while its row is open", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([shell(1, "Wait for the server")]);
      yield* settled(() => rows(element).length === 1);
      click(lineButton(element, "Wait for the server"));
      yield* settled(() => double.tails().length === 1);
      yield* double.show([]);
      yield* settled(() => double.tails().length === 0);
      expect(rows(element)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stops the job once at a press, shows Stopping meanwhile, and shows a refusal as a line with Stop pressable again",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* double.show([shell(1, "Wait for the server")]);
        yield* settled(() => rows(element).length === 1);
        click(lineButton(element, "Wait for the server"));
        yield* settled(() => buttonNamed(element, "Stop") !== null);
        yield* double.answerCancelNext({ _tag: "Failed", message: "the command is not running" });
        click(buttonNamed(element, "Stop"));
        yield* settled(() => alertText(element) !== null);
        expect(alertText(element)).toBe("Could not stop: the command is not running");
        expect(double.cancelled).toStrictEqual([{ job: jobId(1), session: expect.any(String) }]);
        expect(buttonNamed(element, "Stop")?.getAttribute("aria-disabled")).toBeNull();
        click(buttonNamed(element, "Stop"));
        yield* settled(() => double.cancelled.length === 2);
        yield* settled(
          () => alertText(element) === null && buttonNamed(element, "Stopping") !== null,
        );
        click(buttonNamed(element, "Stopping"));
        yield* settled(() => false);
        expect(double.cancelled).toHaveLength(2);
        expect(buttonNamed(element, "Stopping")?.getAttribute("aria-disabled")).toBe("true");
      }).pipe(Effect.scoped),
  );
});

describe("a row of another owner", () => {
  it.effect("opens in place to Stop alone, with no subscription", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([job(1, "acme/render", "Render the charts")]);
      yield* settled(() => rows(element).length === 1);
      click(lineButton(element, "Render the charts"));
      yield* settled(() => buttonNamed(element, "Stop") !== null);
      expect(tailText(element)).toStrictEqual([]);
      expect(commandText(element)).toBeNull();
      expect(double.tailsOpened).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("a child session's row", () => {
  it.effect("opens the child's conversation beside, and does nothing when the job just ended", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([child(1, "Review the migration")]);
      yield* settled(() => rows(element).length === 1);
      expect(rows(element)[0]?.expanded).toBeNull();
      yield* double.answerChildNext("01KDVDNA006WS0A7AS7VS1T4T9");
      click(lineButton(element, "Review the migration"));
      yield* settled(() => double.opened.length === 1);
      expect(double.opened).toStrictEqual([
        {
          feature: "pico/conversation-ui/conversation",
          props: { session: "01KDVDNA006WS0A7AS7VS1T4T9" },
          where: "beside",
        },
      ]);
      click(lineButton(element, "Review the migration"));
      yield* settled(() => false);
      expect(double.opened).toHaveLength(1);
      expect(alertText(element)).toBeNull();
      expect(double.tailsOpened).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows a line in the row when pico cannot say which session it is", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([child(1, "Review the migration")]);
      yield* settled(() => rows(element).length === 1);
      yield* double.answerChildNext({ _tag: "Offline", reason: "lost the connection" });
      click(lineButton(element, "Review the migration"));
      yield* settled(() => alertText(element) !== null);
      expect(alertText(element)).toBe(
        "Could not open the session: pico is not reachable (lost the connection)",
      );
      expect(double.opened).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("an automation's row", () => {
  it.effect("opens the page of the execution that has the job's id, beside", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([job(1, "pico/automation-tools", "harbor/ci/windows-installer")]);
      yield* settled(() => rows(element).length === 1);
      click(lineButton(element, "harbor/ci/windows-installer"));
      yield* settled(() => double.opened.length === 1);
      expect(double.opened).toStrictEqual([
        {
          feature: "pico/automation-ui/execution",
          props: { execution: jobId(1) },
          where: "beside",
        },
      ]);
      expect(rows(element)).toHaveLength(1);
      expect(alertText(element)).toBeNull();
    }).pipe(Effect.scoped),
  );
});

const eight = Array.from({ length: 8 }, (_, at) => shell(at + 1, `Job ${at + 1}`));

describe("many jobs", () => {
  it.effect(
    "show 3 rows and 5 more running when wide, and all of them folded into 8 running on a narrow tray",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* widthOf(900);
        yield* double.show(eight);
        yield* settled(() => rows(element).length === 3);
        expect(rows(element).map(({ name }) => name)).toStrictEqual(["Job 1", "Job 2", "Job 3"]);
        expect(summaryOf(element)).toStrictEqual({ text: "5 more running", expanded: "false" });
        yield* widthOf(400);
        yield* settled(() => rows(element).length === 0);
        expect(rows(element)).toStrictEqual([]);
        expect(summaryOf(element)).toStrictEqual({ text: "8 running", expanded: "false" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show three rows and no extra line when wide and 3 running when narrow, and one job is never folded",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* widthOf(900);
        yield* double.show(eight.slice(0, 3));
        yield* settled(() => rows(element).length === 3);
        expect(summaryOf(element)).toBeNull();
        yield* widthOf(400);
        yield* settled(() => rows(element).length === 0);
        expect(summaryOf(element)?.text).toBe("3 running");
        yield* double.show(eight.slice(0, 1));
        yield* settled(() => rows(element).length === 1);
        expect(summaryOf(element)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("unfold with the line, and folding closes every opened row and its subscription", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* widthOf(900);
      yield* double.show(eight);
      yield* settled(() => rows(element).length === 3);
      click(element.querySelector("section[aria-label='Running jobs'] > button"));
      yield* settled(() => rows(element).length === 8);
      expect(summaryOf(element)).toStrictEqual({ text: "Show less", expanded: "true" });
      click(lineButton(element, "Job 6"));
      yield* settled(() => double.tails().length === 1);
      click(element.querySelector("section[aria-label='Running jobs'] > button"));
      yield* settled(() => rows(element).length === 3);
      yield* settled(() => double.tails().length === 0);
      expect(summaryOf(element)?.text).toBe("5 more running");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep an opened row on the page when the tray gets narrow, and count only the hidden rows",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const element = yield* open(double);
        yield* widthOf(900);
        yield* double.show(eight.slice(0, 5));
        yield* settled(() => rows(element).length === 3);
        click(lineButton(element, "Job 2"));
        yield* settled(() => double.tails().length === 1);
        yield* widthOf(400);
        yield* settled(() => rows(element).length === 1);
        expect(rows(element)[0]?.name).toBe("Job 2");
        expect(double.tails()).toStrictEqual([jobId(2)]);
        expect(summaryOf(element)?.text).toBe("5 running");
      }).pipe(Effect.scoped),
  );
});

describe("the tray beside the composer", () => {
  it.effect("keeps the message field, and its rows are buttons a keyboard reaches", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const element = yield* open(double);
      yield* double.show([shell(1, "Run the slow test suite"), child(2, "Review the migration")]);
      yield* settled(() => rows(element).length === 2);
      expect(element.querySelector("[data-message-field]")).not.toBeNull();
      const buttons = [...element.querySelectorAll("section[aria-label='Running jobs'] button")];
      expect(buttons).toHaveLength(2);
      expect(buttons.every((button) => button.getAttribute("type") === "button")).toBe(true);
    }).pipe(Effect.scoped),
  );
});
