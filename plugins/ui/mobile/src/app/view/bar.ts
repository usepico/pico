import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import { markView } from "@usepico/host-mark";
import { CountsState, CountsView } from "../api.ts";
import { badgeText, lookOf, needs as needsText, waitingOf } from "./say.ts";
import { type H, Message, sheetOf } from "./sheet.ts";
import {
  AskPairing,
  HostRow,
  HostsState,
  OpenHostsScreen,
  OpenSession,
  SetSheet,
  SwitchHost,
} from "../../page/api.ts";

// How long the rows of the sheet stand still after a finger left them, for the click that follows.
const CLICK_WITHIN = "300 millis";

export const Release = Command.make(
  "pico/ui-mobile/ReleaseRows",
  { args: { touch: Schema.Finite } },
  ({ touch }) => Effect.sleep(CLICK_WITHIN).pipe(Effect.as(Message.Untouched({ touch }))),
);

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

const barOf = (
  h: H,
  hosts: ReadonlyArray<HostRow>,
  current: string | null,
  away: boolean,
  inert: boolean,
  counts: CountsView,
) => {
  const { now, shown, hidden } = placing(hosts, current);
  if (now === undefined) return undefined;
  const look = (host: HostRow) => lookOf(host, counts.lines[host.hostId], counts.now, counts.clock);
  const nowLook = look(now);
  const hiddenWaiting = hidden.reduce(
    (sum, host) => sum + waitingOf(counts.lines[host.hostId]).length,
    0,
  );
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
        .attr("aria-label", `Host: ${now.name}. ${nowLook.short}`)
        .on("click", Message.PressedSheet())
        .children(
          markView(h, now.hostId, "28px", nowLook.mark).attr("data-host", now.hostId),
          h.span
            .class("pico-hwho")
            .children(
              h.span.class("pico-hname").children(now.name),
              h.span
                .class(nowLook.hot ? "pico-hsay pico-hot" : "pico-hsay")
                .children(nowLook.short),
            ),
          chevrons(h),
        ),
      ...shown.map((host) => {
        const hostLook = look(host);
        const [oldest] = waitingOf(counts.lines[host.hostId]);
        const count = waitingOf(counts.lines[host.hostId]).length;
        return h.button
          .key(`host-${host.hostId}`)
          .attr("type", "button")
          .class("pico-hicon")
          .attr("aria-label", `${host.name}. ${hostLook.short}`)
          .on(
            "click",
            oldest === undefined
              ? Message.PressedHost({ hostId: host.hostId })
              : Message.PressedWaiting({ hostId: host.hostId, session: oldest.session }),
          )
          .children(
            markView(h, host.hostId, "22px", hostLook.mark).attr("data-host", host.hostId),
            count === 0
              ? undefined
              : h.span.class("pico-badge").attr("aria-hidden", "true").children(badgeText(count)),
          );
      }),
      hidden.length === 0
        ? undefined
        : h.button
            .key("more")
            .attr("type", "button")
            .class("pico-hmore")
            .attr("aria-haspopup", "dialog")
            .attr(
              "aria-label",
              `${hidden.length} more hosts${hiddenWaiting === 0 ? "" : `. ${needsText(hiddenWaiting)}`}`,
            )
            .on("click", Message.PressedSheet())
            .children(
              `+${hidden.length}`,
              hiddenWaiting === 0
                ? undefined
                : h.span
                    .class("pico-badge")
                    .attr("aria-hidden", "true")
                    .children(badgeText(hiddenWaiting)),
            ),
    );
};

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
    // The counts and the hosts the sheet draws from the moment a finger lands on its rows until the tap is over, so that a row
    // that moves under the finger does not take a tap meant for another.
    held: Schema.NullOr(
      Schema.Struct({
        counts: CountsView,
        hosts: Schema.Array(HostRow),
        current: Schema.NullOr(Schema.String),
      }),
    ),
    // Which finger holds them: a release ends the hold of its own touch only, not of one that landed since.
    touch: Schema.Finite,
  }),
  message: Message,
  queries: {
    hosts: { query: HostsState, args: () => ({}) },
    counts: { query: CountsState, args: () => ({}) },
  },
}).make({
  init: () => ({ from: null, pulled: 0, held: null, touch: 0 }),
  update: {
    PressedHost: ($, { hostId }) =>
      $.evolve({ from: null, pulled: 0, held: null }).run(
        SwitchHost.make({ hostId }).pipe(Command.asNoop),
      ),
    PressedWaiting: ($, { hostId, session }) =>
      $.evolve({ from: null, pulled: 0, held: null }).run(
        OpenSession.make({ hostId, session }).pipe(Command.asNoop),
      ),
    PressedSheet: ($) =>
      $.evolve({ held: null }).run(
        SetSheet.make({ open: true }).pipe(
          Command.match({
            onSuccess: () => Message.Succeeded(),
            onFailure: () => Message.Succeeded(),
          }),
        ),
      ),
    PressedClose: ($) =>
      $.evolve({ from: null, pulled: 0, held: null }).run(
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
    Touched: ($) => {
      const counts = Option.getOrNull(AsyncResult.value($.queries.counts));
      const hosts = Option.getOrUndefined(AsyncResult.value($.queries.hosts));
      return $.evolve({
        held:
          $.model.held ??
          (counts === null || hosts?._tag !== "Ready"
            ? null
            : { counts, hosts: hosts.hosts, current: hosts.current }),
        touch: $.model.touch + 1,
      });
    },
    Lifted: ($) => $.run(Release.make({ touch: $.model.touch })),
    Untouched: ($, { touch }) => ($.model.touch === touch ? $.evolve({ held: null }) : $.model),
    Grabbed: ($, { y }) => $.evolve({ from: y, pulled: 0 }),
    Dragged: ($, { y }) =>
      $.model.from === null ? $.model : $.evolve({ pulled: Math.max(0, y - $.model.from) }),
    Released: ($) => {
      if ($.model.from === null) return $.model;
      return $.model.pulled > CLOSE_AT
        ? $.evolve({ from: null, pulled: 0, held: null }).run(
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
    const counts: CountsView = Option.getOrElse(AsyncResult.value(h.queries.counts), () => ({
      now: 0,
      clock: { locale: "en-US", hour12: false, timeZone: "UTC" },
      lines: {},
    }));
    const held = view.sheet ? model.held : null;
    return h.div
      .class("pico-switch")
      .children(
        barOf(
          h,
          view.hosts,
          view.current,
          view.bar === "away",
          view.sheet || view.bar === "away",
          counts,
        ),
        sheetOf(
          h,
          held?.hosts ?? view.hosts,
          held === null ? view.current : held.current,
          view.sheet,
          model.pulled,
          model.from !== null,
          held?.counts ?? counts,
          model.touch,
        ),
      );
  },
});
