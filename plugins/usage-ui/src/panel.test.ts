// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonDouble, settled, show } from "../test/panel.ts";

const dom = globalThis as unknown as import("happy-dom").Window;
const fable = { provider: "anthropic", model: "claude-fable-5" };
const found = (cost?: number, sinceCost?: number) => ({
  _tag: "Found",
  model: fable,
  usage: {
    input: 1200,
    output: 640,
    cacheRead: 52000,
    cacheWrite: 3100,
    ...(cost === undefined ? {} : { cost }),
  },
  since: {
    input: 4600,
    output: 2350,
    cacheRead: 181000,
    cacheWrite: 9800,
    ...(sinceCost === undefined ? {} : { cost: sinceCost }),
  },
});

describe("the usage item in the footer", () => {
  it.effect("reads nothing while closed, and reads the numbers when the button is pressed", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(0.03, 0.09));
      const { button, cells } = yield* show(double);
      yield* settled(() => button() !== null);
      yield* settled(() => false);
      expect(double.calls).toStrictEqual([]);
      expect(button()?.getAttribute("aria-label")).toBe("Usage");
      expect(button()?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(button()?.hasAttribute("aria-expanded")).toBe(false);
      button()?.click();
      yield* settled(() => cells().length === 6);
      expect(button()?.getAttribute("aria-expanded")).toBe("true");
      expect(cells()).toStrictEqual([
        ["Kind", "This message", "Since you asked"],
        ["Input", "1,200", "4,600"],
        ["Cache read", "52,000", "181,000"],
        ["Cache write", "3,100", "9,800"],
        ["Output", "640", "2,350"],
        ["Estimated cost", "$0.03", "$0.09"],
      ]);
      expect(double.usageCalls()).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the cost row out for a reply without a cost, and shows the reply's own cost with an empty sum when one reply in the sum has none",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.answerWith(found(undefined, undefined));
        const { button, cells, panel } = yield* show(double);
        yield* settled(() => button() !== null);
        button()?.click();
        yield* settled(() => cells().length === 5);
        expect(cells().map(([label]) => label)).toStrictEqual([
          "Kind",
          "Input",
          "Cache read",
          "Cache write",
          "Output",
        ]);
        expect(panel()?.textContent).not.toContain("$");
      }).pipe(Effect.scoped),
  );

  it.effect("shows the reply's own cost and no amount for a sum that has a gap", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(0.0042, undefined));
      const { button, cells } = yield* show(double);
      yield* settled(() => button() !== null);
      button()?.click();
      yield* settled(() => cells().length === 6);
      expect(cells().at(-1)).toStrictEqual(["Estimated cost", "$0.0042", ""]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says it cannot read the numbers while pico is away, and reads again when opened once pico is back",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.answerWith({ _tag: "Offline", reason: "connection closed" });
        const { button, panel, cells } = yield* show(double);
        yield* settled(() => button() !== null);
        button()?.click();
        yield* settled(() => panel()?.textContent?.includes("could not be read") === true);
        expect(panel()?.textContent).toBe(
          "The usage could not be read: pico is not reachable (connection closed). Try again once it is running.",
        );
        expect(panel()?.querySelector("[role='alert']")).not.toBeNull();
        button()?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        yield* settled(() => panel() === null);
        yield* double.answerWith(found(0.03, 0.09));
        button()?.click();
        yield* settled(() => cells().length === 6);
        expect(double.usageCalls()).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("closes on Escape and returns the focus to the button", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(0.03, 0.09));
      const { button, panel, cells } = yield* show(double);
      yield* settled(() => button() !== null);
      button()?.click();
      yield* settled(() => cells().length === 6);
      dom.document.dispatchEvent(
        new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      yield* settled(() => panel() === null);
      expect(button()?.getAttribute("aria-expanded")).toBe("false");
      yield* settled(() => dom.document.activeElement === button());
      expect(dom.document.activeElement).toBe(button());
    }).pipe(Effect.scoped),
  );

  for (const [name, holder, ends] of [
    ["an ancestor of the button the press landed on", "ancestor", "button"],
    ["a heading outside the button's ancestors that pico focused on purpose", "heading", "heading"],
  ] as const)
    it.effect(
      `after the panel closes with the focus on ${name}, the focus ends on the ${ends}`,
      () =>
        Effect.gen(function* () {
          const double = yield* daemonDouble;
          yield* double.answerWith(found(0.03, 0.09));
          const { element, button, panel, cells } = yield* show(double);
          yield* settled(() => button() !== null);
          button()?.click();
          yield* settled(() => cells().length === 6);
          const heading = dom.document.createElement("h2");
          heading.tabIndex = -1;
          dom.document.body.append(heading);
          element.tabIndex = -1;
          element.dispatchEvent(
            new dom.PointerEvent("pointerdown", {
              bubbles: true,
              isPrimary: true,
              button: 0,
              pointerType: "mouse",
            }),
          );
          (holder === "ancestor" ? element : heading).focus();
          element.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, detail: 1 }));
          if (holder === "heading") heading.focus();
          yield* settled(() => panel() === null);
          yield* settled(() => false);
          expect(dom.document.activeElement).toBe(holder === "ancestor" ? button() : heading);
          heading.remove();
        }).pipe(Effect.scoped),
    );

  it.effect(
    "says why the usage could not be read when pico answers with a failure, and that a reply with no stored usage has none",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.answerWith({ _tag: "Failed", message: "the session is locked" });
        const { button, panel } = yield* show(double);
        yield* settled(() => button() !== null);
        button()?.click();
        yield* settled(() => panel()?.textContent?.includes("could not be read") === true);
        expect(panel()?.textContent).toBe("The usage could not be read: the session is locked");
        button()?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        yield* settled(() => panel() === null);
        yield* double.answerWith({ _tag: "NotFound" });
        button()?.click();
        yield* settled(() => panel()?.textContent === "This reply has no stored usage.");
        expect(panel()?.textContent).toBe("This reply has no stored usage.");
      }).pipe(Effect.scoped),
  );
});
