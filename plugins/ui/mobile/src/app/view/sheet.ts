import type * as Html from "effect/ui/html/Html";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import { markView } from "@usepico/host-mark";
import type { HostRow } from "../../page/api.ts";
import type { CountsView } from "../api.ts";
import { lookOf, needsYou, waitingText } from "./say.ts";

export const Message = UiSchema.TaggedEnum({
  PressedHost: { hostId: Schema.String },
  PressedWaiting: { hostId: Schema.String, session: Schema.String },
  PressedSheet: {},
  PressedClose: {},
  PressedManage: {},
  PressedAdd: {},
  OpenedScreen: { add: Schema.Boolean },
  Grabbed: { y: Schema.Finite },
  Dragged: { y: Schema.Finite },
  Released: {},
  // A finger is on the rows of the sheet, lifted from them, or taken from them by a scroll.
  Touched: {},
  Lifted: {},
  // The finger that landed as touch number `touch` is gone, or taken from the rows by a scroll.
  Untouched: { touch: Schema.Finite },
  Succeeded: {},
});

export type H = Html.H<typeof Message.Type>;

const check = (h: H) =>
  h.svg
    .class("pico-check")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attrs({ d: "M5 12.5l4.5 4.5L19 7.5" }));

const plus = (h: H) =>
  h.svg
    .class("pico-foot-icon")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attrs({ d: "M12 5v14M5 12h14" }));

const sliders = (h: H) =>
  h.svg
    .class("pico-foot-icon")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(
      h.path.attrs({ d: "M4 7h8M16 7h4M4 17h4M12 17h8" }),
      h.circle.attrs({ cx: "14", cy: "7", r: "2" }),
      h.circle.attrs({ cx: "10", cy: "17", r: "2" }),
    );

export const sheetOf = (
  h: H,
  hosts: ReadonlyArray<HostRow>,
  current: string | null,
  open: boolean,
  pulled: number,
  grabbing: boolean,
  counts: CountsView,
  touch: number,
) => {
  const rows = needsYou(counts, hosts, current);
  return h.div
    .key("sheet")
    .class(open ? "pico-sheet-layer pico-open" : "pico-sheet-layer")
    .attr("inert", open ? undefined : "")
    .children(
      h.div.key("backdrop").class("pico-backdrop").on("click", Message.PressedClose()),
      h.div
        .key("panel")
        .class("pico-sheet")
        .attr("role", "dialog")
        .attr("aria-modal", "true")
        .attr("tabindex", "-1")
        .attr("aria-labelledby", h.id("sheet-title"))
        .attr(
          "style",
          open
            ? `transform:translateY(${pulled}px);${grabbing ? "transition:none" : ""}`
            : undefined,
        )
        .children(
          h.div
            .key("grab")
            .class("pico-grab")
            .on("pointerdown", ({ y }) => Message.Grabbed({ y }), { capturePointer: true })
            .on("pointermove", ({ y }) => Message.Dragged({ y }))
            .on("pointerup", () => Message.Released())
            .on("pointercancel", () => Message.Released())
            .children(
              h.span.class("pico-handle").attr("aria-hidden", "true"),
              // With waiting sessions the list starts at "Needs you", and the dialog keeps its name for a screen reader.
              h.h2
                .attr("id", h.id("sheet-title"))
                .class(rows.length === 0 ? undefined : "pico-sr")
                .children("Hosts"),
            ),
          h.div
            .key("lists")
            .class("pico-sheet-lists")
            .on("pointerdown", () => Message.Touched())
            .on("pointerup", () => Message.Lifted())
            .on("pointercancel", () => Message.Untouched({ touch }))
            .children(
              rows.length === 0
                ? undefined
                : h.section.key("needs").children(
                    h.h3.class("pico-sheet-heading").children("Needs you"),
                    h.ul.class("pico-sheet-needs").children(
                      ...rows.map((row) =>
                        h.li.key(`${row.host.hostId} ${row.session}`).children(
                          h.button
                            .attr("type", "button")
                            .class("pico-row pico-need")
                            .attr(
                              "aria-label",
                              `${row.about ?? "Waiting for your answer"}. ${row.host.name}, ${waitingText(row.since, counts.now)}`,
                            )
                            .on(
                              "click",
                              Message.PressedWaiting({
                                hostId: row.host.hostId,
                                session: row.session,
                              }),
                            )
                            .children(
                              markView(
                                h,
                                row.host.hostId,
                                "26px",
                                lookOf(
                                  row.host,
                                  counts.lines[row.host.hostId],
                                  counts.now,
                                  counts.clock,
                                ).mark,
                              ),
                              h.span.class("pico-who").children(
                                h.bdi
                                  .class("pico-about")
                                  .attr("dir", "auto")
                                  .children(row.about ?? "Waiting for your answer"),
                                h.span
                                  .class("pico-hsay pico-hline")
                                  .children(
                                    h.bdi.class("pico-hname").children(row.host.name),
                                    h.span
                                      .class("pico-hwait")
                                      .children(`, ${waitingText(row.since, counts.now)}`),
                                  ),
                              ),
                            ),
                        ),
                      ),
                    ),
                  ),
              rows.length === 0 ? undefined : h.h3.class("pico-sheet-heading").children("Hosts"),
              h.ul.class("pico-sheet-hosts").children(
                ...hosts.map((host) =>
                  h.li.key(host.hostId).children(
                    h.button
                      .attr("type", "button")
                      .class(host.hostId === current ? "pico-row pico-row-now" : "pico-row")
                      .attr("aria-current", host.hostId === current ? "true" : undefined)
                      .attr(
                        "aria-label",
                        `${host.name}. ${lookOf(host, counts.lines[host.hostId], counts.now, counts.clock).full}`,
                      )
                      .on("click", Message.PressedHost({ hostId: host.hostId }))
                      .children(
                        markView(
                          h,
                          host.hostId,
                          "26px",
                          lookOf(host, counts.lines[host.hostId], counts.now, counts.clock).mark,
                        ),
                        h.span
                          .class("pico-who pico-one")
                          .children(
                            h.span.class("pico-hname").children(host.name),
                            h.span
                              .class(
                                lookOf(host, counts.lines[host.hostId], counts.now, counts.clock)
                                  .hot
                                  ? "pico-hsay pico-hot"
                                  : "pico-hsay",
                              )
                              .children(
                                lookOf(host, counts.lines[host.hostId], counts.now, counts.clock)
                                  .full,
                              ),
                          ),
                        host.hostId === current ? check(h) : undefined,
                      ),
                  ),
                ),
              ),
            ),
          h.div
            .key("foot")
            .class("pico-sheet-foot")
            .children(
              h.button
                .attr("type", "button")
                .class("pico-button pico-filled")
                .on("click", Message.PressedAdd())
                .children(plus(h), "Add a host"),
              h.button
                .attr("type", "button")
                .class("pico-button pico-filled")
                .on("click", Message.PressedManage())
                .children(sliders(h), "Manage"),
            ),
        ),
    );
};
