import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import { SessionId } from "@usepico/transcript/api";
import { isMod } from "@usepico/ui/client";
import { type Focus, pillOf } from "../fold.ts";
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
  | { readonly _tag: "Unpin"; readonly session: SessionId }
  | { readonly _tag: "Hover"; readonly over: boolean }
  | { readonly _tag: "Focus"; readonly focus: Focus | null }
  | {
      readonly _tag: "Asking";
      readonly asking: { readonly count: number; readonly up: boolean } | null;
    };

const asking = `button.${styles.opener}[data-mark="needs you"]:not([aria-current="true"])`;

// What the whole list hears, once, as its rows are made by plugins:
// - Whether the pointer is over the list, as the list has it when it is made and at each enter and leave. A
//   finger counts until it lifts.
// - A press on the archive button, or on the unpin button that takes its place in a pinned row, that pico's own row
//   content has, and a tap on it, which opens the session.
// - Command+Enter on a session's own button opens that session beside, and one that a plugin's button in the
//   row gets does not. The Menu key still reaches the element that opens the row's menu, which a handler of
//   keydown on the button would stop.
// - While a row's menu is open, a click on its plugin content is swallowed: some browsers send one when the
//   finger of a long press lifts, and the kit's menu cannot stop it from running a plugin's button.
// - A row that moves to another group is made again, and pico gives the focus it had to the session's own
//   button in the new place, only when the element that had it is gone from the page and the page's focus is on no element.
// - The session or the button of a group that has the focus, so that the list never takes that row or button away.
// - How many drawn sessions that need the user lie out of view, and whether the nearest is above, and a press on
//   the pill, which scrolls to that session and gives it the focus.
export const RowEvents = Mount.makeStream(
  "pico/workspaces-ui/RowEvents",
  { args: {} },
  (node: HTMLElement) =>
    Stream.callback<RowEvent>((queue) => {
      const controller = new AbortController();
      const { signal } = controller;
      let focused: {
        readonly element: Element;
        readonly session: string | null;
        readonly pillRow: Element | null;
        readonly group: string | null;
      } | null = null;
      let headings: ReadonlyArray<string> = [];
      const headingButtons = () => [...node.querySelectorAll<HTMLElement>("h2 button[data-group]")];
      const nearestHeading = (group: string) => {
        const at = headings.indexOf(group);
        const kept = new Map(headingButtons().map((button) => [button.dataset.group, button]));
        return [...headings.slice(at + 1), ...headings.slice(0, at).reverse()]
          .map((id) => kept.get(id))
          .find((button) => button !== undefined);
      };
      const outOfView = new Map<Element, boolean>();
      const nearest = () =>
        pillOf(
          node.getBoundingClientRect(),
          [...outOfView].map(([row, visible]) => ({
            row,
            box: row.getBoundingClientRect(),
            visible,
          })),
        );
      let focusKey: string | null = null;
      const tell = (session: SessionId | null, more: string | null) => {
        const key = `${session}|${more}`;
        if (key === focusKey) return;
        focusKey = key;
        Queue.offerUnsafe(queue, {
          _tag: "Focus",
          focus: session === null && more === null ? null : { session, more },
        });
      };
      let told: string | null = null;
      const report = () => {
        const near = nearest();
        const next = near === null ? null : { count: near.count, up: near.up };
        const key = JSON.stringify(next);
        if (key === told) return;
        told = key;
        Queue.offerUnsafe(queue, { _tag: "Asking", asking: next });
      };
      const seen = new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries)
            if (outOfView.has(target)) outOfView.set(target, intersectionRatio >= 0.5);
          report();
        },
        { root: node, threshold: [0, 0.5, 1] },
      );
      const scan = () => {
        const rows = new Set<Element>(
          [...node.querySelectorAll(asking)].flatMap(
            (button) => button.closest<HTMLElement>("li") ?? [],
          ),
        );
        for (const row of outOfView.keys())
          if (!rows.has(row)) {
            seen.unobserve(row);
            outOfView.delete(row);
          }
        for (const row of rows)
          if (!outOfView.has(row)) {
            outOfView.set(row, true);
            seen.observe(row);
          }
        report();
      };
      const observer = new MutationObserver(() => {
        scan();
        if (focused === null) return;
        if (focused.element.isConnected) {
          if (focused.group !== null) headings = headingButtons().map((b) => b.dataset.group ?? "");
          return;
        }
        const { activeElement } = node.ownerDocument;
        if (activeElement !== null && activeElement !== node.ownerDocument.body) {
          focused = null;
          return;
        }
        const { session, pillRow, group } = focused;
        focused = null;
        if (group !== null) {
          nearestHeading(group)?.focus();
          return;
        }
        if (pillRow !== null) {
          // The pill went away with the focus on it: the row it pointed to is the place to go on from, or the
          // first session of the list, or its first heading.
          const own = pillRow.isConnected ? ownButtonOfRow(pillRow) : null;
          (
            own ??
            node.querySelector<HTMLElement>(ownButtons) ??
            node.querySelector<HTMLElement>("h2 button")
          )?.focus();
          return;
        }
        if (session === null) return;
        for (const button of node.querySelectorAll<HTMLElement>(ownButtons)) {
          if (button.dataset.session === session) {
            button.focus();
            return;
          }
        }
        node.querySelector<HTMLElement>('h2 button[data-lists-focused="true"]')?.focus();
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
                (
                  target.closest(`.${styles.content}`) ?? target.closest(`.${styles.heading}`)
                )?.parentElement?.hasAttribute("data-popup-open")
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
              if (target instanceof Element && target.closest("[data-pill]") !== null) {
                const row = nearest()?.row;
                if (row === undefined) return;
                row.scrollIntoView({
                  block: "center",
                  behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "auto"
                    : "smooth",
                });
                ownButtonOfRow(row)?.focus({ preventScroll: true });
                return;
              }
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
                  _tag: button.classList.contains(styles.unpin ?? "") ? "Unpin" : "Archive",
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
                pillRow: target.closest("[data-pill]") === null ? null : (nearest()?.row ?? null),
                group: target instanceof HTMLElement ? (target.dataset.group ?? null) : null,
              };
              if (focused.group !== null)
                headings = headingButtons().map((b) => b.dataset.group ?? "");
              tell(
                focused.session === null ? null : SessionId.make(focused.session),
                target.closest<HTMLElement>("[data-more]")?.dataset.more ?? null,
              );
            },
            { signal },
          );
          // The focus left on purpose when its element is still on the page after the event.
          node.addEventListener(
            "focusout",
            ({ target }) =>
              queueMicrotask(() => {
                if (focused?.element === target && focused.element.isConnected) focused = null;
                if (!node.contains(node.ownerDocument.activeElement)) tell(null, null);
              }),
            { signal },
          );
          observer.observe(node, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["data-mark", "aria-current"],
          });
          node.addEventListener("scroll", report, { signal, passive: true });
          scan();
        }),
        () =>
          Effect.sync(() => {
            observer.disconnect();
            seen.disconnect();
            controller.abort();
          }),
      );
    }),
);
