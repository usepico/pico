// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";

const css = await Bun.file("plugins/conversation-ui/src/ui/conversation.module.css").text();

const happy = (
  globalThis as unknown as {
    readonly happyDOM: { readonly settings: { device: { prefersReducedMotion: string } } };
  }
).happyDOM;

// The animation a marked row has inside the conversation's column, whichever list draws the row.
const animationOf = (reduced: boolean) => {
  happy.settings.device.prefersReducedMotion = reduced ? "reduce" : "no-preference";
  document.head.replaceChildren();
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.body.innerHTML = `<div class="column"><ol><li data-arrived>marked</li></ol></div>`;
  const row = document.querySelector("li");
  if (row === null) throw new Error("no row");
  const computed = getComputedStyle(row);
  return computed.animationName || computed.animation.split(" ")[0];
};

it.each([
  [false, "arrived"],
  [true, "arrived-steady"],
])("shades a marked row of any list in the column, with reduced motion %s", (reduced, name) => {
  expect(animationOf(reduced)).toBe(name);
});
