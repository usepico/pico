// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { keepSheetFocus } from "@usepico/ui-mobile/sheet-focus";

const find = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};

// Ends after the observer of keepSheetFocus has seen the change: observers run in the order they were made.
const seen = Effect.promise(
  () =>
    new Promise<void>((resolve) => {
      const after = new MutationObserver(() => {
        after.disconnect();
        resolve();
      });
      after.observe(find("#root"), { childList: true });
      find("#root").append(document.createElement("i"));
    }),
);
const open = (on: boolean) =>
  Effect.suspend(() => {
    find(".pico-sheet-layer").classList.toggle("pico-open", on);
    return seen;
  });

beforeEach(() => {
  document.body.innerHTML = `<div id="root"><button class="pico-hcurrent">Harbor</button>
    <div class="pico-sheet-layer"><div class="pico-backdrop"></div><div class="pico-sheet" tabindex="-1"><button>Add</button></div></div></div>`;
  keepSheetFocus(find("#root"));
});

it.effect(
  "moves the focus into the sheet when it opens and back to what opened it when it closes",
  () =>
    Effect.gen(function* () {
      const trigger = find(".pico-hcurrent");
      trigger.focus();
      yield* open(true);
      expect(document.activeElement).toBe(find(".pico-sheet"));
      yield* open(false);
      expect(document.activeElement).toBe(trigger);
    }),
);

it.effect("closes the sheet on Escape, and only while it is open", () =>
  Effect.gen(function* () {
    let clicks = 0;
    find(".pico-backdrop").addEventListener("click", () => (clicks += 1));
    const press = () =>
      find("#root").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    press();
    expect(clicks).toBe(0);
    yield* open(true);
    press();
    expect(clicks).toBe(1);
  }),
);
