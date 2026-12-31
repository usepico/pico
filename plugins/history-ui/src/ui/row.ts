import type * as Html from "effect/ui/html/Html";
import * as DateTime from "effect/DateTime";
import type { Mark } from "@usepico/palette-ui/api";
import { isMod } from "@usepico/ui/client";
import { ageLabel } from "./age.ts";
import { Message } from "./commands.ts";
import { type Row, type Show, untitled } from "./rows.ts";
import type { Seq, SessionId } from "@usepico/transcript/api";
import styles from "./history.module.css";

type H = Html.H<typeof Message.Type>;

// The place for what a click opens: beside with Mod, else in the place of the conversation that is open.
// Control+click is a right click on a Mac, the one platform where Control is not Mod, and opens nothing.
const placeOf = (keys: Pick<Html.PointerPayload, "ctrl" | "meta">) => {
  if (isMod(keys)) return "beside" as const;
  return keys.ctrl ? undefined : ("reuse" as const);
};

const opened = (
  session: SessionId,
  seq: Seq | null,
  keys: Pick<Html.PointerPayload, "ctrl" | "meta">,
) => {
  const where = placeOf(keys);
  return where === undefined ? undefined : Message.ClickedRow({ session, seq, where });
};

// The text cut at the marks, which are the ranges of it to draw marked.
const pieces = (h: H, text: string, marks: ReadonlyArray<Mark>) => {
  const bounds = [0, ...marks.flatMap(([start, end]) => [start, end]), text.length];
  return bounds.slice(0, -1).flatMap((start, at) => {
    const piece = text.slice(start, bounds[at + 1]);
    return piece === "" ? [] : [at % 2 === 1 ? h.mark.children(piece) : piece];
  });
};

export interface Drawn {
  readonly show: Show;
  readonly now: number;
  readonly unarchiving: ReadonlyArray<SessionId>;
}

export const rowView = (h: H, { root, marks, found }: Row, { show, now, unarchiving }: Drawn) => {
  const title = root.title ?? untitled;
  const note = found === null ? null : `${root.id}-note`;
  return h.li
    .key(root.id)
    .attr("data-session", root.id)
    .children(
      h.div
        .class(styles.row)
        .attrs(root.archived ? { "data-archived": "" } : {})
        .children(
          h.button
            .class(styles.open)
            .attrs({
              type: "button",
              "data-open": "",
              ...(note === null ? {} : { "aria-describedby": note }),
            })
            .on("click", (click) => opened(root.id, found?.seq ?? null, click))
            .on(
              "keydown",
              (press) =>
                press.key === "Enter" && isMod(press)
                  ? opened(root.id, found?.seq ?? null, press)
                  : undefined,
              { preventDefault: true },
            )
            .children(
              h.span.class(styles.title).children(pieces(h, title, marks)),
              root.archived && show === "all" && h.span.class(styles.badge).children("Archived"),
            ),
          h.span.class(styles.meta).children(
            h.span.class(styles.where).children(root.workspace?.name ?? "No workspace"),
            h.span.class(styles.slot).children(
              h.time
                .class(styles.when)
                .attr("datetime", DateTime.formatIso(DateTime.makeUnsafe(root.last)))
                .children(ageLabel(root.last, now)),
              root.archived &&
                h.button
                  .class(styles.unarchive)
                  .attrs({
                    type: "button",
                    "aria-label": `Unarchive ${title}`,
                    ...(unarchiving.includes(root.id) ? { "aria-disabled": "true" } : {}),
                  })
                  .on("click", () =>
                    Message.PressedUnarchive({
                      session: root.id,
                      title,
                      leaving: show === "archived",
                    }),
                  )
                  .children("Unarchive"),
            ),
          ),
          found !== null &&
            h.p
              .class(styles.snippet)
              .attr("id", note ?? "")
              .children(pieces(h, found.snippet, found.marks)),
        ),
    );
};
