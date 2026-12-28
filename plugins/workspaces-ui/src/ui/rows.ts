import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { isMod } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import type { DraftNode, SessionGroup, SessionNode } from "../tree.ts";
import { icon } from "./icons.ts";
import { Choice, Target } from "./row-menu.ts";
import { Notice, Undo } from "./notice.ts";
import styles from "./tree.module.css";

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

export const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  ClickedNewWorkspace: { where: Where },
  ClosedNewWorkspace: {},
  CreatedWorkspace: { workspace: WorkspaceId, where: Where },
  Began: { session: Schema.NullOr(SessionId), where: Where },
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

const sessionItem = (
  h: H,
  trigger: Trigger,
  { id, title }: SessionNode,
  current: boolean,
  mark: Mark | undefined,
) =>
  h.li.key(id).children(
    trigger({ _tag: "Session", id }, rowOpens(id)).children(
      openerOf(h, id, title, current)
        .class(styles.session)
        .attr("data-mark", mark)
        .children(
          mark !== undefined &&
            mark !== "needs you" &&
            h.span
              .class(styles.lead)
              .attr("aria-hidden", "true")
              .children(h.span.class(styles[mark])),
          h.span.class(styles.name).children(title),
          mark !== undefined && " ",
          mark === "needs you"
            ? h.span.class(styles.word).children(markWords[mark])
            : mark !== undefined && h.span.class(styles.visuallyHidden).children(markWords[mark]),
        ),
    ),
  );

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
    .class(styles.draftItem)
    .children(
      trigger({ _tag: "Draft", id }, rowOpens(id)).children(
        restored ? row.onMount(TakeFocus().pipe(Mount.map(() => TreeMessage.TookFocus()))) : row,
      ),
      !sending &&
        h.button
          .class(styles.discard)
          .attrs({ type: "button", "aria-label": `Discard draft ${name}` })
          .on("click", TreeMessage.ClickedDiscard({ session: id }))
          .children(icon(h, "x")),
    );
};

const isWorkspace = Schema.is(WorkspaceId);

export const groupSection = (
  h: H,
  trigger: Trigger,
  { key, name, drafts, sessions }: SessionGroup,
  restored: SessionId | null,
  current: SessionId | null,
  marks: ReadonlyMap<SessionId, Mark>,
) =>
  h.section
    .key(key)
    .class(styles.group)
    .attr("aria-label", name)
    .children(
      (isWorkspace(key) ? trigger({ _tag: "Workspace", id: key }) : h.div).children(
        h.h2
          .class(styles.heading)
          .children(icon(h, "folder"), h.span.class(styles.headingName).children(name)),
      ),
      drafts.length + sessions.length === 0
        ? h.p.class(styles.note).children("No sessions")
        : h.ul
            .class(styles.sessions)
            .children(
              ...drafts.map((node) =>
                draftItem(h, trigger, node, node.id === restored, node.id === current),
              ),
              ...sessions.map((node) =>
                sessionItem(h, trigger, node, node.id === current, marks.get(node.id)),
              ),
            ),
    );
