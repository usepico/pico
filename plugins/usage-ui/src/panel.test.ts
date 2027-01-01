// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonDouble, settled, show } from "../test/panel.ts";

const dom = globalThis as unknown as import("happy-dom").Window;
const fable = { provider: "anthropic", model: "claude-fable-5" };
const found = (usage: Record<string, number>, modelMs: number | null = 49_000) => ({
  _tag: "Found",
  model: fable,
  usage,
  requests: 3,
  ...(modelMs === null ? {} : { modelMs }),
});
const sum = {
  input: 4600,
  output: 2350,
  cacheRead: 181000,
  cacheWrite: 9800,
  cost: 0.09,
};
const { cost: _cost, ...uncosted } = sum;

describe("the usage item in the footer", () => {
  it.effect("reads nothing while closed, and reads the numbers when the button is pressed", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(sum));
      const { button, cells } = yield* show(double);
      yield* settled(() => button() !== null);
      yield* settled(() => false);
      expect(double.calls).toStrictEqual([]);
      expect(button()?.getAttribute("aria-label")).toBe("Usage");
      expect(button()?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(button()?.hasAttribute("aria-expanded")).toBe(false);
      button()?.click();
      yield* settled(() => cells().length === 4);
      expect(button()?.getAttribute("aria-expanded")).toBe("true");
      expect(cells()).toStrictEqual([
        ["Estimated cost", "$0.09"],
        ["Input", "195k · 93% cached"],
        ["Output", "2.4k · ~48 tok/s"],
        ["Model requests", "3"],
      ]);
      expect(double.usageCalls()).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("names the model of the reply and its effort above the numbers", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith({ ...found(sum), model: { ...fable, effort: "high" } });
      const { button, panel } = yield* show(double);
      yield* settled(() => button() !== null);
      button()?.click();
      yield* settled(() => panel()?.querySelector("[data-testid='usage-ui/model']") != null);
      expect(panel()?.querySelector("[data-testid='usage-ui/model']")?.textContent).toBe(
        "claude-fable-5 · High",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("shows no button when the text is not the last of its run", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { element, button } = yield* show(double, false);
      yield* settled(() => false);
      expect(button()).toBeNull();
      expect(element.querySelector("span")?.textContent).toBe("");
      expect(double.calls).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the cost row out of a sum without a cost and keeps the other rows", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(uncosted));
      const { button, cells, panel } = yield* show(double);
      yield* settled(() => button() !== null);
      button()?.click();
      yield* settled(() => cells().length === 3);
      expect(cells()).toStrictEqual([
        ["Input", "195k · 93% cached"],
        ["Output", "2.4k · ~48 tok/s"],
        ["Model requests", "3"],
      ]);
      expect(panel()?.textContent).not.toContain("$");
    }).pipe(Effect.scoped),
  );

  for (const [name, answer, input, output] of [
    ["no start time", found(sum, null), "195k · 93% cached", "2.4k"],
    ["a sum of no time", found(sum, 0), "195k · 93% cached", "2.4k"],
    [
      "a speed below one token a second",
      found({ ...sum, output: 100 }, 1_000_000),
      "195k · 93% cached",
      "100",
    ],
    [
      "nothing read from the cache",
      found({ input: 640, output: 2350, cacheRead: 0, cacheWrite: 0, cost: 0.09 }),
      "640",
      "2.4k · ~48 tok/s",
    ],
  ] as const)
    it.effect(`leaves out the words after the dot that ${name} cannot back`, () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        yield* double.answerWith(answer);
        const { button, cells } = yield* show(double);
        yield* settled(() => button() !== null);
        button()?.click();
        yield* settled(() => cells().length === 4);
        expect(cells().slice(1, 3)).toStrictEqual([
          ["Input", input],
          ["Output", output],
        ]);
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
        yield* double.answerWith(found(sum));
        button()?.click();
        yield* settled(() => cells().length === 4);
        expect(double.usageCalls()).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("closes on Escape and returns the focus to the button", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.answerWith(found(sum));
      const { button, panel, cells } = yield* show(double);
      yield* settled(() => button() !== null);
      button()?.click();
      yield* settled(() => cells().length === 4);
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
          yield* double.answerWith(found(sum));
          const { element, button, panel, cells } = yield* show(double);
          yield* settled(() => button() !== null);
          button()?.click();
          yield* settled(() => cells().length === 4);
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
