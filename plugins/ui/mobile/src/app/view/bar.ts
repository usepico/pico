import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { markView } from "@usepico/host-mark";
import {
  AskPairing,
  type HostRow,
  HostsState,
  OpenHostsScreen,
  SetSheet,
  SwitchHost,
} from "../../page/api.ts";

const Message = UiSchema.TaggedEnum({
  PressedHost: { hostId: Schema.String },
  PressedSheet: {},
  PressedClose: {},
  PressedManage: {},
  PressedAdd: {},
  OpenedScreen: { add: Schema.Boolean },
  Grabbed: { y: Schema.Finite },
  Dragged: { y: Schema.Finite },
  Released: {},
  Succeeded: {},
});

type H = Html.H<typeof Message.Type>;

// How far down the sheet is dragged before letting go closes it.
const CLOSE_AT = 60;

// The hosts as the bar shows them: the current one by name, then up to four others by icon in the list's order. With
// more than four others the bar shows three and counts the rest.
export const placing = (hosts: ReadonlyArray<HostRow>, current: string | null) => {
  const now = hosts.find((host) => host.hostId === current) ?? hosts[0];
  const others = hosts.filter((host) => host !== now);
  return {
    now,
    shown: others.length > 4 ? others.slice(0, 3) : others,
    hidden: others.length > 4 ? others.slice(3) : [],
  };
};

const chevrons = (h: H) =>
  h.svg
    .class("pico-chevrons")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attrs({ d: "M8 10l4-4 4 4M8 14l4 4 4-4" }));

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

const barOf = (
  h: H,
  hosts: ReadonlyArray<HostRow>,
  current: string | null,
  away: boolean,
  inert: boolean,
) => {
  const { now, shown, hidden } = placing(hosts, current);
  if (now === undefined) return undefined;
  return h.nav
    .key("bar")
    .class(away ? "pico-hbar pico-away" : "pico-hbar")
    .attr("aria-label", "Hosts")
    .attr("inert", inert ? "" : undefined)
    .children(
      h.button
        .key(`current-${now.hostId}`)
        .attr("type", "button")
        .class("pico-hcurrent")
        .attr("aria-haspopup", "dialog")
        .attr("aria-label", `Host: ${now.name}`)
        .on("click", Message.PressedSheet())
        .children(
          markView(h, now.hostId, "28px").attr("data-host", now.hostId),
          h.span.class("pico-hname").children(now.name),
          chevrons(h),
        ),
      ...shown.map((host) =>
        h.button
          .key(`host-${host.hostId}`)
          .attr("type", "button")
          .class("pico-hicon")
          .attr("aria-label", host.name)
          .on("click", Message.PressedHost({ hostId: host.hostId }))
          .children(markView(h, host.hostId, "22px").attr("data-host", host.hostId)),
      ),
      hidden.length === 0
        ? undefined
        : h.button
            .key("more")
            .attr("type", "button")
            .class("pico-hmore")
            .attr("aria-haspopup", "dialog")
            .attr("aria-label", `${hidden.length} more hosts`)
            .on("click", Message.PressedSheet())
            .children(`+${hidden.length}`),
    );
};

const sheetOf = (
  h: H,
  hosts: ReadonlyArray<HostRow>,
  current: string | null,
  open: boolean,
  pulled: number,
  grabbing: boolean,
) =>
  h.div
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
              h.h2.attr("id", h.id("sheet-title")).children("Hosts"),
            ),
          h.ul.class("pico-sheet-hosts").children(
            ...hosts.map((host) =>
              h.li.key(host.hostId).children(
                h.button
                  .attr("type", "button")
                  .class(host.hostId === current ? "pico-row pico-row-now" : "pico-row")
                  .attr("aria-current", host.hostId === current ? "true" : undefined)
                  .on("click", Message.PressedHost({ hostId: host.hostId }))
                  .children(
                    markView(h, host.hostId, "26px"),
                    h.span.class("pico-hname").children(host.name),
                    host.hostId === current ? check(h) : undefined,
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

// The bar over the bottom of a host's session list, and the sheet of hosts that rises over it. The page covers the screen
// and shows the host's page through. The app passes the touches outside the bar to the host's page, and takes every touch
// while the sheet is open.
export const BarPage = Html.component({
  name: "BarPage",
  props: Schema.Struct({}),
  model: Schema.Struct({
    // Where the finger that pulls the sheet down started, and how far it has gone.
    from: Schema.NullOr(Schema.Finite),
    pulled: Schema.Finite,
  }),
  message: Message,
  queries: { hosts: { query: HostsState, args: () => ({}) } },
}).make({
  init: () => ({ from: null, pulled: 0 }),
  update: {
    PressedHost: ($, { hostId }) =>
      $.evolve({ from: null, pulled: 0 }).run(SwitchHost.make({ hostId }).pipe(Command.asNoop)),
    PressedSheet: ($) =>
      $.run(
        SetSheet.make({ open: true }).pipe(
          Command.match({
            onSuccess: () => Message.Succeeded(),
            onFailure: () => Message.Succeeded(),
          }),
        ),
      ),
    PressedClose: ($) =>
      $.evolve({ from: null, pulled: 0 }).run(
        SetSheet.make({ open: false }).pipe(
          Command.match({
            onSuccess: () => Message.Succeeded(),
            onFailure: () => Message.Succeeded(),
          }),
        ),
      ),
    PressedManage: ($) =>
      $.evolve({ from: null, pulled: 0 }).run(
        OpenHostsScreen.make({ form: false }).pipe(
          Command.match({
            onSuccess: () => Message.OpenedScreen({ add: false }),
            onFailure: () => Message.Succeeded(),
          }),
        ),
      ),
    PressedAdd: ($) =>
      $.evolve({ from: null, pulled: 0 }).run(
        OpenHostsScreen.make({ form: true }).pipe(
          Command.match({
            onSuccess: () => Message.OpenedScreen({ add: true }),
            onFailure: () => Message.Succeeded(),
          }),
        ),
      ),
    OpenedScreen: ($, { add }) =>
      add ? $.run(AskPairing.make({ scan: false }).pipe(Command.asNoop)) : $.model,
    Grabbed: ($, { y }) => $.evolve({ from: y, pulled: 0 }),
    Dragged: ($, { y }) =>
      $.model.from === null ? $.model : $.evolve({ pulled: Math.max(0, y - $.model.from) }),
    Released: ($) => {
      if ($.model.from === null) return $.model;
      return $.model.pulled > CLOSE_AT
        ? $.evolve({ from: null, pulled: 0 }).run(
            SetSheet.make({ open: false }).pipe(
              Command.match({
                onSuccess: () => Message.Succeeded(),
                onFailure: () => Message.Succeeded(),
              }),
            ),
          )
        : $.evolve({ from: null, pulled: 0 });
    },
    Succeeded: ($) => $.model,
  },
  view: (h, model) => {
    const view = Option.getOrUndefined(AsyncResult.value(h.queries.hosts));
    if (
      view === undefined ||
      view._tag !== "Ready" ||
      view.bar === "none" ||
      view.hosts.length === 0
    )
      return h.div;
    return h.div
      .class("pico-switch")
      .children(
        barOf(h, view.hosts, view.current, view.bar === "away", view.sheet || view.bar === "away"),
        sheetOf(h, view.hosts, view.current, view.sheet, model.pulled, model.from !== null),
      );
  },
});
