import * as Effect from "effect/Effect";
import type { Element as DomElement } from "happy-dom";
import { rightClick, settled } from "./tree.ts";
import { rowOf } from "./menus.ts";

// The titles of the first seven characters in each group, with the heading of the group.
export const groupsOf = (element: DomElement) =>
  [...element.querySelectorAll("section")].map((section) => ({
    heading: section.getAttribute("aria-label") ?? "",
    rows: [...section.querySelectorAll("li [data-own]")].map(
      (own) => own.querySelector("span")?.textContent ?? "",
    ),
  }));

// The text of the slot at the end of each row of a group, in order.
export const slotsOf = (element: DomElement, heading: string) => {
  const section = [...element.querySelectorAll("section")].find(
    (each) => each.getAttribute("aria-label") === heading,
  );
  return [...(section?.querySelectorAll("li [data-own]") ?? [])].map(
    (own) => own.children[1]?.children[0]?.textContent ?? "",
  );
};

export const buttonsOf = (element: DomElement, label: string) =>
  [...element.querySelectorAll(`button[aria-label^="${label} "]`)].map((each) =>
    each.getAttribute("aria-label"),
  );

export const pinFrom = (element: DomElement, n: number, label: string) =>
  Effect.gen(function* () {
    rightClick(element, rowOf(n));
    yield* settled(() =>
      [...element.querySelectorAll('[role="menuitem"]')].some((each) => each.textContent === label),
    );
    const item = [...element.querySelectorAll('[role="menuitem"]')].find(
      (each) => each.textContent === label,
    );
    if (item === undefined)
      throw new Error(
        `no menu item ${label} of row ${n} among ${[...element.querySelectorAll('[role="menuitem"]')].map((each) => each.textContent).join()}`,
      );
    (item as unknown as { click: () => void }).click();
  });
