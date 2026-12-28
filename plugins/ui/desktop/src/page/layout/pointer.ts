import * as Effect from "effect/Effect";
import type { Anchor } from "@usepico/ui-page/menu";

export interface Target {
  readonly kind: "tab" | "space";
  readonly id: string;
}

const targetOf = (node: EventTarget | null): Target | undefined => {
  if (!(node instanceof Element) || node instanceof HTMLInputElement) return undefined;
  const tab = node.closest<HTMLElement>(".dv-tab");
  const id =
    tab?.dataset["tabPanelId"] ??
    tab?.querySelector<HTMLElement>("[data-tab-id]")?.dataset["tabId"];
  if (id !== undefined) return { kind: "tab", id };
  const space = node.closest<HTMLElement>(".pico-space")?.dataset["space"];
  return space === undefined ? undefined : { kind: "space", id: space };
};

// The x of a row in dockview's list of tabs that do not fit also closes the list.
const overflowRowOf = (node: Element) => node.closest(".dv-tabs-overflow-container .dv-tab");

const isMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

// A middle click closes the tab or Space chip under it, and a right click, the context menu key or
// Shift+F10 opens its menu. They run before dockview's handlers, which would activate or drag the
// tab, and leave a field alone.
export const listenForPointers = (on: {
  readonly close: (target: Target) => void;
  readonly menu: (target: Target, at: Anchor) => void;
}) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const listening = new AbortController();
      const options = { capture: true, signal: listening.signal };
      document.addEventListener(
        "mousedown",
        (event) => {
          if (event.button === 1 && targetOf(event.target) !== undefined) event.preventDefault();
        },
        options,
      );
      document.addEventListener(
        "auxclick",
        (event) => {
          const target = targetOf(event.target);
          if (event.button !== 1 || target === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          const row = event.target instanceof Element ? overflowRowOf(event.target) : null;
          if (row === null) on.close(target);
          else row.querySelector<HTMLElement>(".dv-default-tab-action")?.click();
        },
        options,
      );
      document.addEventListener(
        "contextmenu",
        (event) => {
          const target = targetOf(event.target);
          if (target === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          on.menu(target, { left: event.clientX, top: event.clientY, bottom: event.clientY });
        },
        options,
      );
      document.addEventListener(
        "keydown",
        (event) => {
          const target = targetOf(event.target);
          if (target === undefined || !isMenuKey(event)) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.target instanceof HTMLElement)
            on.menu(target, event.target.getBoundingClientRect());
        },
        options,
      );
      return listening;
    }),
    (listening) => Effect.sync(() => listening.abort()),
  );
