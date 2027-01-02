// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vitest";
import paletteUi from "@usepico/palette-ui/ui";
import { show } from "../test/palette.ts";

const press = () => {
  const command = paletteUi.commands.find(({ id }) => id === "pico/palette-ui/open");
  if (command === undefined) throw new Error("palette-ui has no command to open the box");
  return Effect.asVoid(command.run as Effect.Effect<unknown>);
};

const isOpen = (element: Element) => element.querySelector("dialog")?.hasAttribute("open") === true;

it.effect("opens the box that comes within a second of a press nobody took", () =>
  Effect.gen(function* () {
    yield* press();
    const soon = yield* show();
    expect(isOpen(soon.element as unknown as Element)).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect("does not open a box that comes more than a second after a press nobody took", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["Date"] });
    yield* press();
    vi.advanceTimersByTime(1500);
    const late = yield* show();
    expect(isOpen(late.element as unknown as Element)).toBe(false);
  }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())), Effect.scoped),
);
