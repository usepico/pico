import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import type { SessionId } from "@usepico/transcript/api";
import { icon, isMod } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { SessionRow } from "../api.ts";
import { ageLabel, sinceLine } from "../age.ts";
import type { Group, Grouping, Session } from "../groups.ts";
import type { DraftNode } from "../tree.ts";
import type { Rows } from "../fold.ts";
import { Now } from "./times/clock.ts";
import { heading } from "./group-heading.ts";
import { markWords, shapeOf } from "./marks/mark-shapes.ts";
import { type Target, TreeMessage, type Where } from "./tree-model.ts";
import styles from "./tree.module.css";

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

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

const openerOf = (h: H, session: SessionId, current: boolean) =>
  h.button
    .attr("type", "button")
    .attr("data-testid", "workspaces-ui/session-opener")
    .attr("data-session", session)
    .on("click", (click) =>
      clicked(({ where }) => TreeMessage.ClickedSession({ session, where }), click),
    )
    .attr("aria-current", current ? "true" : undefined);

// The element that opens a menu with a right click, the Menu key or a long press, around the row's button.
export type Trigger = (
  target: Target,
  opens?: ReturnType<typeof rowOpens>,
) => ReturnType<H["div"]["attr"]>;

const slotOf = <Msg>(
  h: Html.H<Msg>,
  { mark, lastMessage, workspace }: Session,
  now: number | null,
  showsWorkspace: boolean,
) =>
  showsWorkspace
    ? [
        mark !== null && shapeOf(h, mark),
        workspace !== null && h.span.class(styles.workspace).children(workspace.name),
      ]
    : mark === null
      ? now === null
        ? ""
        : ageLabel(lastMessage, now)
      : shapeOf(h, mark);

const ownContent = <Msg>(
  h: Html.H<Msg>,
  session: Session,
  now: number | null,
  showsWorkspace: boolean,
  pinned: boolean,
) => {
  const { id, title, mark } = session;
  return h.div
    .class(styles.own)
    .attr("data-own", "true")
    .children(
      h.span
        .class(styles.name)
        .attrs({ "aria-hidden": "true", "data-testid": "workspaces-ui/own-row-title" })
        .children(title),
      h.span.class(styles.slot).children(
        h.span
          .class(styles.shown, showsWorkspace && styles.named)
          .attrs({ "aria-hidden": "true", "data-testid": "workspaces-ui/own-row-slot" })
          .children(slotOf(h, session, now, showsWorkspace)),
        mark !== "running" &&
          mark !== "paused" &&
          mark !== "needs you" &&
          h.button
            .key(pinned ? "unpin" : "archive")
            .class(styles.archive, pinned && styles.unpin)
            .attrs({
              type: "button",
              title: pinned ? "Unpin" : "Archive",
              "data-session": id,
              "aria-label": `${pinned ? "Unpin" : "Archive"} ${title}`,
            })
            .children(icon(h, pinned ? "pico-workspaces-ui-pin" : "archive", styles.icon)),
      ),
    );
};

const stateLine = (session: Session, now: number | null) =>
  session.mark !== null ? markWords[session.mark] : now === null ? null : sinceLine(session, now);

const workspaceName = ({ workspace }: Pick<Session, "workspace">, showsWorkspace: boolean) =>
  showsWorkspace && workspace !== null ? workspace.name : null;

const sessionItem = (
  h: H,
  trigger: Trigger,
  session: Session,
  current: boolean,
  now: number | null,
  showsWorkspace: boolean,
  pinned: boolean,
) => {
  const { id, title, mark } = session;
  const where = workspaceName(session, showsWorkspace);
  return h.li
    .key(id)
    .class(styles.listed)
    .children(
      // Chromium 156 leaves a row without a layout box when its button gets a new multi-line `title` in the patch
      // that moves it, so the tooltip sits on the element around the button.
      trigger({ _tag: "Session", id })
        .attrs({
          "data-testid": "workspaces-ui/session-row",
          title: [title, where, stateLine(session, now), id]
            .filter((line) => line !== null)
            .join("\n"),
        })
        .children(
          openerOf(h, id, current)
            .attr(
              "aria-description",
              [
                mark === null ? stateLine(session, now) : null,
                pinned ? "Pinned" : null,
                where === null ? null : `Workspace ${where}`,
              ]
                .filter((line) => line !== null)
                .join(", ") || undefined,
            )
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
              props: { session, current, showsWorkspace, pinned },
              fallback: () => ownContent(h, session, now, showsWorkspace, pinned),
            }),
          ),
        ),
    );
};

const draftItem = (
  h: H,
  trigger: Trigger,
  { id, name, sending }: DraftNode,
  workspace: Session["workspace"],
  restored: boolean,
  current: boolean,
  showsWorkspace: boolean,
) => {
  const where = workspaceName({ workspace }, showsWorkspace);
  const row = openerOf(h, id, current)
    .class(styles.session, styles.draft)
    .attr("aria-description", where === null ? undefined : `Workspace ${where}`)
    .children(
      h.span.class(styles.name).children(name),
      " ",
      h.span
        .class(styles.mark, where !== null && styles.named)
        .children(
          sending ? "Sending" : "Draft",
          where !== null &&
            h.span.class(styles.workspace).attr("aria-hidden", "true").children(where),
        ),
    );
  return h.li
    .key(id)
    .class(styles.listed, styles.draftItem)
    .children(
      trigger({ _tag: "Draft", id }, rowOpens(id))
        .attrs({
          "data-testid": "workspaces-ui/session-row",
          title: [name, where, id].filter((line) => line !== null).join("\n"),
        })
        .children(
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
  group: Group,
  { rows, button }: Rows,
  options: {
    readonly collapsed: boolean;
    readonly restored: SessionId | null;
    readonly current: SessionId | null;
    readonly focused: SessionId | null;
    readonly drafts: ReadonlyMap<SessionId, DraftNode>;
    readonly now: number | null;
    readonly showsWorkspace: boolean;
    readonly pins: ReadonlySet<SessionId>;
    readonly grouping: Grouping;
  },
) => {
  const { id, title, sessions } = group;
  const { collapsed, restored, current, focused, drafts, now, showsWorkspace, pins, grouping } =
    options;
  return h.section
    .key(id)
    .class(styles.group)
    .attr("aria-label", title)
    .attr("data-testid", "workspaces-ui/group")
    .children(
      (isWorkspace(id) ? trigger({ _tag: "Workspace", id }) : h.div)
        .key("heading")
        .children(heading(h, group, collapsed, focused, grouping)),
      collapsed
        ? null
        : sessions.length === 0 && button === null
          ? h.p.class(styles.note).children("No sessions")
          : h.ul.class(styles.sessions).children(
              ...rows.map((session) => {
                if (!session.draft)
                  return sessionItem(
                    h,
                    trigger,
                    session,
                    session.id === current,
                    now,
                    showsWorkspace,
                    pins.has(session.id),
                  );
                const node = drafts.get(session.id);
                return (
                  node !== undefined &&
                  draftItem(
                    h,
                    trigger,
                    node,
                    session.workspace,
                    node.id === restored,
                    node.id === current,
                    showsWorkspace,
                  )
                );
              }),
              button !== null &&
                h.li
                  .key("more")
                  .class(styles.listed)
                  .children(
                    h.button
                      .class(styles.more)
                      .attrs({ type: "button", "data-more": id })
                      .on("click", TreeMessage.ClickedMore({ group: id }))
                      .children(button),
                  ),
            ),
    );
};

export const OwnRow = Html.component({
  name: "SessionRow",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { now: { query: Now, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const now = AsyncResult.getOrElse(h.queries.now, () => null);
    return ownContent(h, h.props.session, now, h.props.showsWorkspace, h.props.pinned);
  },
});
