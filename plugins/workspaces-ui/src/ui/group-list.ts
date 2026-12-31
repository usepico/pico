import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import type * as ContextMenu from "effect/ui/kit/ContextMenu";
import type { SessionId } from "@usepico/transcript/api";
import { rowsOf, type Seen } from "../fold.ts";
import { type Grouping, namesWorkspace } from "../groups.ts";
import type { Shown } from "../hold.ts";
import type { DraftNode } from "../tree.ts";
import { pill } from "./group-heading.ts";
import { menuOf } from "./menu/row-menu.ts";
import { type RowEvent, RowEvents } from "./row-events.ts";
import { groupSection } from "./rows.ts";
import { type Target, TreeMessage } from "./tree-model.ts";
import styles from "./tree.module.css";

export interface GroupList {
  readonly shown: ReadonlyArray<Shown>;
  readonly grouping: Grouping;
  readonly collapsed: ReadonlySet<string>;
  readonly expanded: ReadonlySet<string>;
  readonly seen: Seen;
  readonly drafts: ReadonlyMap<SessionId, DraftNode>;
  readonly now: number | null;
  readonly restored: SessionId | null;
  readonly asking: { readonly count: number; readonly up: boolean } | null;
  readonly menuTarget: Target | null;
  readonly triggers: Map<string, Target>;
  readonly pins: ReadonlySet<SessionId>;
}

const messageOf = (event: RowEvent) => {
  switch (event._tag) {
    case "Open":
      return TreeMessage.ClickedSession({ session: event.session, where: "beside" });
    case "Archive":
      return TreeMessage.ClickedArchive({ session: event.session });
    case "Unpin":
      return TreeMessage.ClickedUnpin({ session: event.session });
    case "Focus":
      return TreeMessage.Focused({ focus: event.focus });
    case "Asking":
      return TreeMessage.Asking({ asking: event.asking });
    case "Hover":
      return TreeMessage.Hovered({ over: event.over });
  }
};

export const groupList = (
  h: Html.H<typeof TreeMessage.Type>,
  parts: ContextMenu.ContextMenuParts,
  list: GroupList,
) =>
  h.div
    .class(styles.groups)
    .onMount(RowEvents({}).pipe(Mount.map(messageOf)))
    .children(
      list.shown.length === 0 && h.p.class(styles.note).children("No sessions yet"),
      ...list.shown.map(({ group, drawn, retained }) =>
        groupSection(
          h,
          (target, opens) => {
            // A row has its button to take the focus, and only a heading needs one of its own.
            const id = h.id(target._tag, target.id);
            list.triggers.set(id, target);
            const row = h.div.class(styles.row).attr("id", id).attr("tabindex", "-1");
            return parts.trigger(
              opens === undefined ? row : row.on("keydown", opens.handler, opens.options),
            );
          },
          group,
          rowsOf(group.id, group.sessions, {
            expanded: list.expanded.has(group.id),
            drawn,
            retained,
            seen: list.seen,
          }),
          {
            collapsed: list.collapsed.has(group.id),
            restored: list.restored,
            current: list.seen.current,
            focused: list.seen.focus?.session ?? null,
            drafts: list.drafts,
            now: list.now,
            showsWorkspace: namesWorkspace(list.grouping, group.id),
            pins: list.pins,
            grouping: list.grouping,
          },
        ),
      ),
      menuOf(
        h,
        parts,
        list.menuTarget,
        list.menuTarget?._tag === "Session" && list.pins.has(list.menuTarget.id),
      ),
      pill(h, list.asking),
    );
