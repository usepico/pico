import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { icon, isMod } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { SessionRow } from "../api.ts";
import { type Group, isOwn, type Session } from "../groups.ts";
import type { DraftNode } from "../tree.ts";
import { Choice, Target } from "./row-menu.ts";
import { Notice, Undo } from "./notice.ts";
import styles from "./tree.module.css";

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

// A session's own button, which a plugin's content cannot be mistaken for.
const isOpener = (element: EventTarget | null): element is HTMLElement =>
  element instanceof HTMLElement && element.matches(`button.${styles.opener}`);

// The button of pico's own that opens a session or a draft, in the row that holds the element.
const ownButtons = `button.${styles.opener}[data-session], button.${styles.session}[data-session]`;

const ownButtonOfRow = (element: Element) =>
  element.closest(`.${styles.listed}`)?.querySelector<HTMLElement>(ownButtons) ?? null;

// What the whole list hears, once, as its rows are made by plugins:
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
    Stream.callback<SessionId>((queue) => {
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
              Queue.offerUnsafe(queue, SessionId.make(session));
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

const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  Began: { session: SessionId, where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedUndo: { undo: Undo },
  TookFocus: {},
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
  OpenedMenu: { target: Schema.NullOr(Target) },
  ClosedMenu: {},
  PickedChoice: { choice: Choice },
  Checked: { session: SessionId, title: Schema.String, running: Schema.Boolean },
  CancelledArchive: {},
  ConfirmedArchive: {},
  Noticed: { notice: Notice },
  CheckedFocus: { free: Schema.Boolean },
  ClosedEdit: {},
});

type H = Html.H<typeof TreeMessage.Type>;

const clicked = (
  message: (args: { readonly where: typeof Where.Type }) => typeof TreeMessage.Type,
  keys: Pick<Html.PointerPayload, "ctrl" | "meta">,
) => {
  if (isMod(keys)) return message({ where: "beside" });
  // Control+click is a right click on a Mac, the one platform where Control is not Mod.
  return keys.ctrl ? undefined : message({ where: "reuse" });
};

// Chromium clicks a focused button on the keypress of Enter, which Command+Enter can lack.
const opensOnEnter = (message: Parameters<typeof clicked>[0]) => ({
  handler: (press: Html.KeyPayload) =>
    press.key === "Enter" && isMod(press) ? clicked(message, press) : undefined,
  options: { preventDefault: true } as const,
});

// A button that opens a conversation in the place of the one in use, or beside it with Mod.
export const opener = (h: H, message: Parameters<typeof clicked>[0]) => {
  const { handler, options } = opensOnEnter(message);
  return h.button
    .attr("type", "button")
    .on("click", (click) => clicked(message, click))
    .on("keydown", handler, options);
};

// A row's keydown is heard on the element around it, as a row that handles keydown itself stops the
// Menu key from reaching that element.
const rowOpens = (session: SessionId) =>
  opensOnEnter(({ where }) => TreeMessage.ClickedSession({ session, where }));

const openerOf = (h: H, session: SessionId, title: string, current: boolean) =>
  h.button
    .attr("type", "button")
    .attr("data-session", session)
    .on("click", (click) =>
      clicked(({ where }) => TreeMessage.ClickedSession({ session, where }), click),
    )
    .attr("title", `${title}\n${session}`)
    .attr("aria-current", current ? "true" : undefined);

const markWords: Record<Mark, string> = {
  "needs you": "Needs you",
  running: "Running",
  failed: "Failed",
  unread: "Unread",
};

// The element that opens a menu with a right click, the Menu key or a long press, around the row's button.
export type Trigger = (
  target: Target,
  opens?: ReturnType<typeof rowOpens>,
) => ReturnType<H["div"]["attr"]>;

const ownContent = <Msg>(h: Html.H<Msg>, { title, mark }: Session) =>
  h.div
    .class(styles.own)
    .attr("data-own", "true")
    .attr("aria-hidden", "true")
    .children(
      mark !== null &&
        mark !== "needs you" &&
        h.span.class(styles.lead).children(h.span.class(styles[mark])),
      h.span.class(styles.name).children(title),
      mark === "needs you" && h.span.class(styles.word).children(markWords[mark]),
    );

const sessionItem = (h: H, trigger: Trigger, session: Session, current: boolean) => {
  const { id, title, mark } = session;
  return h.li
    .key(id)
    .class(styles.listed)
    .children(
      trigger({ _tag: "Session", id }).children(
        openerOf(h, id, title, current)
          .class(styles.opener)
          .attr("data-mark", mark ?? undefined)
          .children(
            h.span.class(styles.visuallyHidden).children(title),
            mark !== null && " ",
            mark !== null && h.span.class(styles.visuallyHidden).children(markWords[mark]),
          ),
        h.div.class(styles.content).children(
          SessionRow.render(h, {
            key: id,
            props: { session, current },
            fallback: () => ownContent(h, session),
          }),
        ),
      ),
    );
};

const draftItem = (
  h: H,
  trigger: Trigger,
  { id, name, sending }: DraftNode,
  restored: boolean,
  current: boolean,
) => {
  const row = openerOf(h, id, name, current)
    .class(styles.session, styles.draft)
    .children(
      h.span.class(styles.name).children(name),
      " ",
      h.span.class(styles.mark).children(sending ? "Sending" : "Draft"),
    );
  return h.li
    .key(id)
    .class(styles.listed, styles.draftItem)
    .children(
      trigger({ _tag: "Draft", id }, rowOpens(id)).children(
        restored ? row.onMount(TakeFocus().pipe(Mount.map(() => TreeMessage.TookFocus()))) : row,
      ),
      !sending &&
        h.button
          .class(styles.discard)
          .attrs({ type: "button", "aria-label": `Discard draft ${name}` })
          .on("click", TreeMessage.ClickedDiscard({ session: id }))
          .children(icon(h, "x", styles.icon)),
    );
};

const isWorkspace = Schema.is(WorkspaceId);

export const groupSection = (
  h: H,
  trigger: Trigger,
  { id, title, sessions }: Group,
  restored: SessionId | null,
  current: SessionId | null,
  drafts: ReadonlyMap<SessionId, DraftNode>,
) =>
  h.section
    .key(id)
    .class(styles.group)
    .attr("aria-label", title)
    .children(
      (isWorkspace(id) ? trigger({ _tag: "Workspace", id }) : h.div).children(
        h.h2
          .class(styles.heading)
          .children(
            isOwn(id) && icon(h, "folder", styles.icon),
            h.span.class(styles.headingName).children(title),
          ),
      ),
      sessions.length === 0
        ? h.p.class(styles.note).children("No sessions")
        : h.ul.class(styles.sessions).children(
            ...sessions.map((session) => {
              if (!session.draft) return sessionItem(h, trigger, session, session.id === current);
              const node = drafts.get(session.id);
              return (
                node !== undefined &&
                draftItem(h, trigger, node, node.id === restored, node.id === current)
              );
            }),
          ),
    );

export const OwnRow = Html.component({
  name: "SessionRow",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => ownContent(h, h.props.session),
});
