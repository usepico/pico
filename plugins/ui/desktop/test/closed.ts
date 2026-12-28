import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { hello, type show } from "./spaces.ts";

export type Window = Effect.Success<typeof show>;

export const open = (window: Window, name: string, where: "tab" | "space" = "tab") =>
  Queue.offer(window.requests, { feature: hello, props: { name }, where, caller: null });

export const tabs = (container: HTMLElement) =>
  [
    ...container.querySelectorAll(
      ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
    ),
  ].map((group) =>
    [...group.querySelectorAll<HTMLElement>(".dv-tab")].map(
      (tab) =>
        container.querySelector(`.pico-tab[data-tab="${tab.dataset["tabPanelId"]}"]`)
          ?.textContent ?? "",
    ),
  );

export const tabOf = (container: HTMLElement, name: string) => {
  const found = [...container.querySelectorAll<HTMLElement>(".pico-tab")].find(
    (content) => content.textContent === `Hello ${name}`,
  )?.dataset["tab"];
  const tab = container.querySelector<HTMLElement>(`.dv-tab[data-tab-panel-id="${found}"]`);
  if (tab === null) throw new Error(`no tab shows ${name}`);
  return tab;
};

export const chipOf = (container: HTMLElement, title: string) => {
  const chip = [...container.querySelectorAll<HTMLElement>(".pico-space")].find(
    (each) => each.textContent === title,
  );
  if (chip === undefined) throw new Error(`no chip says ${title}`);
  return chip;
};

export const middleClick = (target: Element) =>
  target.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));

export const rightClick = (target: HTMLElement) =>
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      button: 2,
      bubbles: true,
      cancelable: true,
      clientX: 9,
      clientY: 9,
    }),
  );

export const disabledIn = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="menu"] [aria-disabled="true"]')].map(
    (item) => item.textContent,
  );
