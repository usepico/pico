import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Popover from "effect/ui/kit/Popover";
import { SessionStarter } from "@usepico/composer-ui/api";
import { Conversation } from "@usepico/conversation-ui/api";
import { DaemonApi, Restricted } from "@usepico/daemon/api";
import { Copies, Daemon, Layout } from "@usepico/ui/client";
import { RestrictedBar } from "../api.ts";
import { askText, card, cardTitle, copiedText } from "../view.ts";
import styles from "./restricted.module.css";

const { actions } = DaemonApi;

const closedPart = "closed";

const Message = UiSchema.TaggedEnum({
  Ticked: {},
  Unreached: {},
  Learned: { restricted: Schema.NullOr(Restricted), closed: Schema.Boolean },
  Opened: {},
  Closed: {},
  PressedCopy: {},
  Copied: { note: Schema.String },
  PressedRestart: {},
  Restarted: { refusal: Schema.NullOr(Schema.String) },
  PressedAsk: {},
  Asked: { session: Schema.String, sent: Schema.Boolean },
});

const CopyDetails = Command.make(
  "pico/restricted-ui/CopyDetails",
  { args: { text: Schema.String } },
  ({ text }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.as(Message.Copied({ note: "Copied to the clipboard." })),
      Effect.orElseSucceed(() => Message.Copied({ note: "The details could not be copied." })),
    ),
);

class Learn extends Command.Service<Learn>()("pico/restricted-ui/Learn", {
  args: {},
  success: Message,
}) {}

class Close extends Command.Service<Close>()("pico/restricted-ui/Close", {
  args: { id: Schema.String },
}) {}

class Restart extends Command.Service<Restart>()("pico/restricted-ui/Restart", {
  args: {},
  success: Message,
}) {}

const services = Layer.mergeAll(
  Learn.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      return () =>
        daemon.call(actions.plugins, {}).pipe(
          Effect.flatMap(({ restricted }) =>
            restricted === null
              ? Effect.succeed(Message.Learned({ restricted, closed: false }))
              : copies
                  .get(restricted.id, closedPart)
                  .pipe(
                    Effect.map((copy) => Message.Learned({ restricted, closed: copy !== null })),
                  ),
          ),
          Effect.orElseSucceed(() => Message.Unreached()),
        );
    }),
  ),
  Close.toLayer(
    Effect.gen(function* () {
      const copies = yield* Copies;
      return ({ id }) =>
        Effect.flatMap(copies.begin, (began) =>
          copies.put(id, closedPart, { meta: "", data: new Uint8Array(1), began }),
        );
    }),
  ),
  Restart.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      return () =>
        daemon.call(actions.restart, {}).pipe(
          Effect.map((answer) =>
            Message.Restarted({ refusal: answer._tag === "Refused" ? answer.message : null }),
          ),
          Effect.catch((failed) =>
            Effect.succeed(
              Message.Restarted({
                refusal: failed._tag === "Offline" ? "pico is not connected." : failed.message,
              }),
            ),
          ),
        );
    }),
  ),
);

const ticks = Stream.fromEffect(Effect.void).pipe(
  Stream.repeat(Schedule.spaced("1 second")),
  Stream.map(() => Message.Ticked()),
);

const Model = Schema.Struct({
  restricted: Schema.NullOr(Restricted),
  // The restricted start the card was last opened or left closed for.
  seen: Schema.NullOr(Schema.String),
  open: Schema.Boolean,
  refusal: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  restarting: Schema.Boolean,
  asking: Schema.Boolean,
  // The session Ask pico to fix it started for this restricted start, which another press shows again.
  asked: Schema.NullOr(Schema.String),
  // How many times Ask pico to fix it started a session, which keys the starter of each.
  asks: Schema.Int,
});

export const RestrictedBarView = Html.component({
  name: "RestrictedBar",
  props: RestrictedBar.props,
  model: Model,
  message: Message,
}).make({
  init: () => ({
    restricted: null,
    seen: null,
    open: false,
    refusal: null,
    note: null,
    restarting: false,
    asking: false,
    asked: null,
    asks: 0,
  }),
  update: {
    Ticked: ($) => $.run(Learn.make({})),
    Unreached: ($) => $.model,
    Learned: ($, { restricted, closed }) =>
      restricted === null
        ? $.evolve({ restricted: null, seen: null, open: false, refusal: null, note: null })
        : restricted.id === $.model.seen
          ? $.evolve({ restricted })
          : $.evolve({
              restricted,
              seen: restricted.id,
              open: !closed,
              refusal: null,
              note: null,
              restarting: false,
              asking: false,
              asked: null,
            }),
    Opened: ($) => $.evolve({ open: true }),
    Closed: ($) =>
      $.model.restricted === null
        ? $.evolve({ open: false })
        : $.evolve({ open: false }).run(Close.make({ id: $.model.restricted.id })),
    PressedCopy: ($) =>
      $.model.restricted === null
        ? $.model
        : $.run(CopyDetails.make({ text: copiedText($.model.restricted) })),
    Copied: ($, { note }) => $.evolve({ note }),
    PressedRestart: ($) =>
      $.model.restarting
        ? $.model
        : $.evolve({ restarting: true, refusal: null }).run(Restart.make({})),
    Restarted: ($, { refusal }) =>
      refusal === null ? $.model : $.evolve({ restarting: false, refusal }),
    PressedAsk: ($) =>
      $.model.asking || $.model.restricted === null
        ? $.model
        : $.model.asked !== null
          ? $.run(Layout.open(Conversation, { session: $.model.asked as never }))
          : $.evolve({ asking: true, asks: (n) => n + 1, note: null }),
    Asked: ($, { session, sent }) => {
      const open = Layout.open(Conversation, { session: session as never });
      return sent
        ? $.evolve({ asking: false, asked: session, open: false }).run(
            open,
            ...($.model.restricted === null ? [] : [Close.make({ id: $.model.restricted.id })]),
          )
        : $.evolve({
            asking: false,
            asked: session,
            note: "Not sent: no model is chosen yet. The details are in the message field of the new session. Choose a model there, then send them.",
          }).run(open);
    },
  },
  subscriptions: () => [Subscription.make("ticks", ticks)],
  view: (h, model) => {
    const { restricted } = model;
    if (restricted === null) return h.span;
    return Popover.Popover(h, {
      props: {
        open: model.open,
        side: "bottom",
        align: "end",
        sideOffset: 6,
        initialFocus: false,
      },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.span.class(styles.item).children(
          model.asking &&
            SessionStarter.render(h, {
              key: `starter-${model.asks}`,
              props: { text: askText(restricted) },
              onEmit: { Started: ({ session, sent }) => Message.Asked({ session, sent }) },
              fallback: () => h.span,
            }),
          popover
            .trigger({ element: h.button })
            .class(styles.pill)
            .attrs({ type: "button", "data-testid": "restricted-ui/button" })
            .children("Restricted"),
          popover.portal(h.div)?.children(
            popover.positioner(h.div.class(styles.positioner)).children(
              popover
                .popup(h.div.class(styles.popup))
                .attr("aria-label", cardTitle)
                .children(
                  card(h, {
                    restricted,
                    refusal: model.refusal,
                    note: model.note,
                    busy: { restart: model.restarting, ask: model.asking },
                    copy: Message.PressedCopy(),
                    restart: Message.PressedRestart(),
                    ask: Message.PressedAsk(),
                  }),
                ),
            ),
          ),
        ),
    });
  },
});

export const restrictedServices = services;
