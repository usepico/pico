import * as Html from "effect/ui/html/Html";
import type { SessionId } from "@usepico/transcript/api";
import { icon, isMod } from "@usepico/ui/client";
import { markCounts } from "../fold.ts";
import { type Group, type Grouping, needsYouGroup, pinnedGroup, totalled } from "../groups.ts";
import { markWords, shapeOf } from "./marks/mark-shapes.ts";
import { TreeMessage } from "./tree-model.ts";
import styles from "./tree.module.css";

type H = Html.H<typeof TreeMessage.Type>;

// A click on a heading folds the group. Control+click is a right click on a Mac, which opens the menu.
const folds = (message: typeof TreeMessage.Type) => (click: Html.PointerPayload) =>
  click.ctrl && !isMod(click) ? undefined : message;

export const heading = (
  h: H,
  { id, title, sessions }: Group,
  collapsed: boolean,
  focused: SessionId | null,
  grouping: Grouping,
) =>
  h.h2.class(styles.heading).children(
    h.button
      .key("fold")
      .class(styles.fold)
      .attrs({
        type: "button",
        "data-testid": "workspaces-ui/group-fold",
        "aria-expanded": collapsed ? "false" : "true",
        "data-group": id,
        "data-lists-focused": String(
          focused !== null && sessions.some((session) => session.id === focused),
        ),
      })
      .on("click", folds(TreeMessage.ClickedHeading({ group: id })))
      .children(
        id === needsYouGroup && h.span.class(styles.asks).attr("aria-hidden", "true").children("?"),
        id === pinnedGroup && icon(h, "pico-workspaces-ui-pin", styles.pinned),
        h.span
          .class(styles.headingName)
          .attr("data-testid", "workspaces-ui/group-name")
          .children(title),
        icon(h, "chevron-down", styles.chevron),
        collapsed &&
          h.span
            .class(styles.counts)
            .attr("data-testid", "workspaces-ui/group-counts")
            .children(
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
        totalled(grouping, id, collapsed, markCounts(sessions).length > 0) &&
          h.span
            .class(styles.total)
            .children(
              h.span.attr("aria-hidden", "true").children(String(sessions.length)),
              h.span
                .class(styles.visuallyHidden)
                .children(`, ${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`),
            ),
      ),
  );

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
