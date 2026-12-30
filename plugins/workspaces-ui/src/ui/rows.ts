import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import { icon, isMod } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { SessionRow } from "../api.ts";
import { ageLabel, sinceLine } from "../age.ts";
import type { Group, Session } from "../groups.ts";
import type { DraftNode } from "../tree.ts";
import { Focus, markCounts, type Rows } from "../fold.ts";
import { Order } from "../hold.ts";
import { Now } from "./times/clock.ts";
import { Choice, Target } from "./row-menu.ts";
import { Notice, Undo } from "./notice.ts";
import styles from "./tree.module.css";

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

const Where = Schema.Literals(["reuse", "beside"]);

export const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  Began: { session: SessionId, where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedArchive: { session: SessionId },
  Hovered: { over: Schema.Boolean },
  ClickedUndo: { undo: Undo },
  TookFocus: {},
  GroupsChanged: {
    groups: Order,
    drafts: Schema.Array(Schema.Struct({ session: SessionId, group: Schema.String })),
  },
  DraftsRead: { drafts: Schema.Array(SessionId) },
  CurrentChanged: {},
  ClickedHeading: { group: Schema.String },
  ClickedMore: { group: Schema.String },
  Focused: { focus: Schema.NullOr(Focus) },
  Asking: { asking: Schema.NullOr(Schema.Struct({ count: Schema.Finite, up: Schema.Boolean })) },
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

const openerOf = (h: H, session: SessionId, current: boolean) =>
  h.button
    .attr("type", "button")
    .attr("data-session", session)
    .on("click", (click) =>
      clicked(({ where }) => TreeMessage.ClickedSession({ session, where }), click),
    )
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

const shapeOf = <Msg>(h: Html.H<Msg>, mark: Mark) =>
  mark === "needs you" ? h.span.class(styles.asks).children("?") : h.span.class(styles[mark]);

const slotOf = <Msg>(h: Html.H<Msg>, { mark, lastMessage }: Session, now: number | null) =>
  mark === null ? (now === null ? "" : ageLabel(lastMessage, now)) : shapeOf(h, mark);

const ownContent = <Msg>(h: Html.H<Msg>, session: Session, now: number | null) => {
  const { id, title, mark } = session;
  return h.div
    .class(styles.own)
    .attr("data-own", "true")
    .children(
      h.span.class(styles.name).attr("aria-hidden", "true").children(title),
      h.span.class(styles.slot).children(
        h.span
          .class(styles.shown)
          .attr("aria-hidden", "true")
          .children(slotOf(h, session, now)),
        mark !== "running" &&
          mark !== "needs you" &&
          h.button
            .class(styles.archive)
            .attrs({
              type: "button",
              title: "Archive",
              "data-session": id,
              "aria-label": `Archive ${title}`,
            })
            .children(icon(h, "archive", styles.icon)),
      ),
    );
};

const stateLine = (session: Session, now: number | null) =>
  session.mark !== null ? markWords[session.mark] : now === null ? null : sinceLine(session, now);

const sessionItem = (
  h: H,
  trigger: Trigger,
  session: Session,
  current: boolean,
  now: number | null,
) => {
  const { id, title, mark } = session;
  return h.li
    .key(id)
    .class(styles.listed)
    .children(
      // Chromium 156 leaves a row without a layout box when its button gets a new multi-line `title` in the patch
      // that moves it, so the tooltip sits on the element around the button.
      trigger({ _tag: "Session", id })
        .attr(
          "title",
          [title, stateLine(session, now), id].filter((line) => line !== null).join("\n"),
        )
        .children(
          openerOf(h, id, current)
            .attr(
              "aria-description",
              mark === null ? (stateLine(session, now) ?? undefined) : undefined,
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
              props: { session, current },
              fallback: () => ownContent(h, session, now),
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
  const row = openerOf(h, id, current)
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
      trigger({ _tag: "Draft", id }, rowOpens(id))
        .attr("title", `${name}\n${id}`)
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

// A click on a heading folds the group. Control+click is a right click on a Mac, which opens the menu.
const folds = (message: typeof TreeMessage.Type) => (click: Html.PointerPayload) =>
  click.ctrl && !isMod(click) ? undefined : message;

const heading = (h: H, { id, title, sessions }: Group, collapsed: boolean) =>
  h.h2.class(styles.heading).children(
    h.button
      .key("fold")
      .class(styles.fold)
      .attrs({ type: "button", "aria-expanded": collapsed ? "false" : "true" })
      .on("click", folds(TreeMessage.ClickedHeading({ group: id })))
      .children(
        h.span.class(styles.headingName).children(title),
        icon(h, "chevron-down", styles.chevron),
        collapsed &&
          h.span.class(styles.counts).children(
            ...markCounts(sessions).map(({ mark, count }) =>
              h.span.class(styles.count).children(
                h.span
                  .class(styles.countShape)
                  .attr("aria-hidden", "true")
                  .children(shapeOf(h, mark), count > 1 && String(count)),
                h.span.class(styles.visuallyHidden).children(` ${count} ${markWords[mark]}`),
              ),
            ),
          ),
      ),
  );

export const groupSection = (
  h: H,
  trigger: Trigger,
  group: Group,
  { rows, button }: Rows,
  options: {
    readonly collapsed: boolean;
    readonly restored: SessionId | null;
    readonly current: SessionId | null;
    readonly drafts: ReadonlyMap<SessionId, DraftNode>;
    readonly now: number | null;
  },
) => {
  const { id, title, sessions } = group;
  const { collapsed, restored, current, drafts, now } = options;
  return h.section
    .key(id)
    .class(styles.group)
    .attr("aria-label", title)
    .children(
      (isWorkspace(id) ? trigger({ _tag: "Workspace", id }) : h.div)
        .key("heading")
        .children(heading(h, group, collapsed)),
      collapsed
        ? null
        : sessions.length === 0
          ? h.p.class(styles.note).children("No sessions")
          : h.ul.class(styles.sessions).children(
              ...rows.map((session) => {
                if (!session.draft)
                  return sessionItem(h, trigger, session, session.id === current, now);
                const node = drafts.get(session.id);
                return (
                  node !== undefined &&
                  draftItem(h, trigger, node, node.id === restored, node.id === current)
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

// A press on it scrolls to the nearest session that needs the user and is drawn but out of view, which RowEvents
// does, as it watches the rows. Its row is always there, so that the room it takes at the end of the list does
// not come and go.
export const pill = (h: H, asking: { readonly count: number; readonly up: boolean } | null) =>
  h.div
    .key("pill")
    .class(styles.pillRow)
    .children(
      asking !== null &&
        h.button
          .key("pill")
          .class(styles.pill)
          .attrs({ type: "button", "data-pill": asking.up ? "up" : "down" })
          .children(
            h.span.class(styles.asks).attr("aria-hidden", "true").children("?"),
            asking.count === 1 ? "Needs you" : `${asking.count} need you`,
            h.span.class(styles.visuallyHidden).children(asking.up ? ", above" : ", below"),
            icon(h, "arrow-up", styles.icon),
          ),
    );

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
    return ownContent(h, h.props.session, now);
  },
});
