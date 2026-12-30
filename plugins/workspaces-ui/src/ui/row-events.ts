import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import { SessionId } from "@usepico/transcript/api";
import { isMod } from "@usepico/ui/client";
import styles from "./tree.module.css";

// A session's own button, which a plugin's content cannot be mistaken for.
const isOpener = (element: EventTarget | null): element is HTMLElement =>
  element instanceof HTMLElement && element.matches(`button.${styles.opener}`);

// The button of pico's own that opens a session or a draft, in the row that holds the element.
const ownButtons = `button.${styles.opener}[data-session], button.${styles.session}[data-session]`;

const ownButtonOfRow = (element: Element) =>
  element.closest(`.${styles.listed}`)?.querySelector<HTMLElement>(ownButtons) ?? null;

export type RowEvent =
  | { readonly _tag: "Open"; readonly session: SessionId }
  | { readonly _tag: "Archive"; readonly session: SessionId }
  | { readonly _tag: "Hover"; readonly over: boolean };

// What the whole list hears, once, as its rows are made by plugins:
// - Whether the pointer is over the list, as the list has it when it is made and at each enter and leave. A
//   finger counts until it lifts.
// - A press on the archive button that pico's own row content has, and a tap on it, which opens the session.
// - Command+Enter on a session's own button opens that session beside, and one that a plugin's button in the
//   row gets does not. The Menu key still reaches the element that opens the row's menu, which a handler of
//   keydown on the button would stop.
// - While a row's menu is open, a click on its plugin content is swallowed: some browsers send one when the
//   finger of a long press lifts, and the kit's menu cannot stop it from running a plugin's button.
// - A row that moves to another group is made again, and pico gives the focus it had to the session's own
//   button in the new place, only when the element that had it is gone from the page and the page's focus is on no element.
export const RowEvents = Mount.makeStream(
  "pico/workspaces-ui/RowEvents",
  { args: {} },
  (node: HTMLElement) =>
    Stream.callback<RowEvent>((queue) => {
      const controller = new AbortController();
      const { signal } = controller;
      let focused: { readonly element: Element; readonly session: string | null } | null = null;
      const observer = new MutationObserver(() => {
        if (focused === null || focused.element.isConnected) return;
        const { activeElement } = node.ownerDocument;
        if (activeElement !== null && activeElement !== node.ownerDocument.body) {
          focused = null;
          return;
        }
        const { session } = focused;
        focused = null;
        if (session === null) return;
        for (const button of node.querySelectorAll<HTMLElement>(ownButtons)) {
          if (button.dataset.session === session) button.focus();
        }
      });
      return Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener(
            "keydown",
            (press) => {
              if (press.key !== "Enter" || !isMod({ ctrl: press.ctrlKey, meta: press.metaKey }))
                return;
              const session = isOpener(press.target) ? press.target.dataset.session : undefined;
              if (session === undefined) return;
              press.preventDefault();
              Queue.offerUnsafe(queue, { _tag: "Open", session: SessionId.make(session) });
            },
            { signal },
          );
          // The window's events are heard on the element it is mounted in, in the capture phase, so this has to
          // come first, from the document.
          node.ownerDocument.addEventListener(
            "click",
            (click) => {
              const { target } = click;
              // The element that opens the menu is the parent of the row's content.
              if (
                target instanceof Element &&
                node.contains(target) &&
                target.closest(`.${styles.content}`)?.parentElement?.hasAttribute("data-popup-open")
              ) {
                click.preventDefault();
                click.stopPropagation();
              }
            },
            { signal, capture: true },
          );
          Queue.offerUnsafe(queue, { _tag: "Hover", over: node.matches(":hover") });
          node.addEventListener(
            "pointerenter",
            () => Queue.offerUnsafe(queue, { _tag: "Hover", over: true }),
            { signal },
          );
          node.addEventListener(
            "pointerleave",
            () => Queue.offerUnsafe(queue, { _tag: "Hover", over: false }),
            { signal },
          );
          node.addEventListener(
            "click",
            (click) => {
              const { target } = click;
              const button =
                target instanceof Element
                  ? target.closest<HTMLElement>(`button.${styles.archive}`)
                  : null;
              if (button === null || button.dataset.session === undefined) return;
              // A device with a mouse and a touch screen shows the button, so a tap on it opens the session.
              if (click instanceof PointerEvent && click.pointerType === "touch")
                ownButtonOfRow(button)?.click();
              else
                Queue.offerUnsafe(queue, {
                  _tag: "Archive",
                  session: SessionId.make(button.dataset.session),
                });
            },
            { signal },
          );
          node.addEventListener(
            "focusin",
            ({ target }) => {
              if (!(target instanceof Element)) return;
              const own = ownButtonOfRow(target);
              focused = {
                element: target,
                session: own === null ? null : (own.dataset.session ?? null),
              };
            },
            { signal },
          );
          // The focus left on purpose when its element is still on the page after the event.
          node.addEventListener(
            "focusout",
            ({ target }) =>
              queueMicrotask(() => {
                if (focused?.element === target && focused.element.isConnected) focused = null;
              }),
            { signal },
          );
          observer.observe(node, { childList: true, subtree: true });
        }),
        () =>
          Effect.sync(() => {
            observer.disconnect();
            controller.abort();
          }),
      );
    }),
);
