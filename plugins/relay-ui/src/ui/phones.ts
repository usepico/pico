import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Device, DeviceId, RelayApi } from "@usepico/relay/api";
import { Daemon } from "@usepico/ui/client";
import { Phones } from "../api.ts";
import { Code, CopyState, ended, expired, restarted, revoked, whyEnded } from "./code.ts";
import { Copy, Link, Offer, Revoke } from "./commands.ts";
import styles from "./phones.module.css";
import { qrCode } from "./qr-code.ts";

const List = UiSchema.TaggedEnum({
  Loading: {},
  RelayOff: {},
  Listed: { phones: Schema.Array(Device) },
});

// A phone whose revoke was pressed: failed is null until pico answers.
const Revoking = Schema.Struct({ id: DeviceId, failed: Schema.NullOr(Schema.String) });

const Model = Schema.Struct({
  list: List,
  code: Code,
  asking: Schema.NullOr(DeviceId),
  revoking: Schema.Array(Revoking),
});

const Message = UiSchema.TaggedEnum({
  Listed: { phones: Schema.Array(Device) },
  FailedList: {},
  PressedNewCode: {},
  Offered: { link: Link, expiresAt: Schema.Int },
  FailedOffer: { offline: Schema.Boolean, reason: Schema.String },
  Expired: { expiresAt: Schema.Int },
  PressedCopy: {},
  EndedCopy: { expiresAt: Schema.Int, copy: CopyState },
  PressedRevoke: { id: DeviceId },
  Cancelled: {},
  Confirmed: { id: DeviceId },
  Revoked: {},
  FailedRevoke: { id: DeviceId, reason: Schema.String },
});

const Cancel = Html.ref("Cancel", "button");

// pico/server refuses the subscription while pico/relay is off, and Daemon starts a refused one again
// only when asked to.
const lists = Stream.unwrap(
  Daemon.useSync((daemon) => daemon.subscribe(RelayApi.actions.watch, {})),
).pipe(
  Stream.map((phones) => Message.Listed({ phones })),
  Stream.catch(() => Stream.succeed(Message.FailedList())),
  Stream.repeat(Schedule.spaced("2 seconds")),
);

// Looks at the clock each second, because a single long timer fires late once a Mac has slept.
const expiryOf = (expiresAt: number) =>
  Clock.currentTimeMillis.pipe(
    Effect.map((now) => expiresAt - now),
    Effect.tap((left) => Effect.sleep(Duration.millis(Math.min(Math.max(left, 0), 1000)))),
    Effect.repeat({ until: (left) => left <= 0 }),
    Effect.as(Message.Expired({ expiresAt })),
    Stream.fromEffect,
  );

const shortTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const dayAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

type H = Html.H<typeof Message.Type>;

const button = (h: H, label: string, message: typeof Message.Type) =>
  h.button.class(styles.button).attr("type", "button").on("click", message).children(label);

const settings = `[plugins."@usepico/relay"]
enabled = true
url = "wss://relay.example"`;

const settingsHelp = (h: H, missing: string) => [
  h.p.children(missing),
  h.p.children(
    "In user/pico.toml in pico's home, this table must hold these lines, with your relay's address as url:",
  ),
  h.pre.class(styles.settings).children(settings),
  h.p.children("Then restart pico."),
];

const codeStatus = (code: typeof Code.Type) =>
  code._tag === "Shown"
    ? `Expires at ${shortTime.format(code.expiresAt)}`
    : code._tag === "Ended"
      ? code.why
      : "";

const pairing = (h: H, code: typeof Code.Type) =>
  h.section
    .class(styles.part)
    .attr("aria-label", "Pair a phone")
    .children(
      h.h2.class(styles.heading).children("Pair a phone"),
      h.p.children("Scan the code with pico on your phone, or copy the link and paste it there."),
      code._tag === "Shown" && qrCode(h, code.link),
      h.p.attr("role", "status").children(codeStatus(code)),
      h.div
        .class(styles.row)
        .children(
          button(h, "New code", Message.PressedNewCode()).attr(
            "aria-disabled",
            code._tag === "Making" ? "true" : "false",
          ),
          code._tag === "Shown" && button(h, "Copy link", Message.PressedCopy()),
          code._tag === "Shown" &&
            code.copy._tag === "Copied" &&
            h.span.attr("role", "status").children("Copied"),
        ),
      code._tag === "Shown" &&
        code.copy._tag === "FailedCopy" &&
        h.p
          .class(styles.alert)
          .attr("role", "alert")
          .children(`The link was not copied: ${code.copy.reason}`),
      code._tag === "Refused" &&
        h.p.class(styles.alert).attr("role", "alert").children(`No code was made: ${code.reason}`),
      code._tag === "Refused" &&
        !code.offline &&
        settingsHelp(h, "A code needs the relay's address."),
    );

const phoneItem = (
  h: H,
  { id, name, pairedAt }: Device,
  { asking, revoking }: typeof Model.Type,
) => {
  const revoke = revoking.find((each) => each.id === id);
  const waiting = revoke !== undefined && revoke.failed === null;
  return h.li
    .key(id)
    .class(styles.phone)
    .children(
      h.div.class(styles.row).children(
        h.span.class(styles.name).children(name),
        h.span.class(styles.muted).children(`Paired ${dayAndTime.format(pairedAt)}`),
        button(h, waiting ? "Revoking…" : "Revoke", Message.PressedRevoke({ id }))
          .attr("aria-label", waiting ? `Revoking ${name}` : `Revoke ${name}`)
          .attr("aria-disabled", waiting ? "true" : "false"),
      ),
      asking === id &&
        h.div
          .class(styles.row)
          .attrs({ role: "group", "aria-label": `Revoke ${name}?` })
          .children(
            h.span
              .class(styles.name)
              .children(
                `Revoke ${name}? It is cut off at once and needs a new code to pair again.`,
              ),
            button(h, "Cancel", Message.Cancelled()).ref(Cancel),
            button(h, "Revoke", Message.Confirmed({ id })),
          ),
      typeof revoke?.failed === "string" &&
        h.p
          .class(styles.alert)
          .attr("role", "alert")
          .children(`${name} was not revoked: ${revoke.failed}`),
    );
};

export const PhonesView = Html.component({
  name: "Phones",
  props: Phones.props,
  model: Model,
  message: Message,
}).make({
  init: () => ({ list: List.Loading(), code: Code.None(), asking: null, revoking: [] }),
  update: {
    Listed: ($, { phones }) => {
      const { list, asking } = $.model;
      const has = (id: DeviceId) => phones.some((phone) => phone.id === id);
      const why = list._tag === "Listed" ? whyEnded(list.phones, phones) : restarted;
      return $.evolve({
        list: () => List.Listed({ phones }),
        code: (code) => ended(code, why),
        asking: () => (asking !== null && has(asking) ? asking : null),
        revoking: (all) => all.filter(({ id, failed }) => failed === null && has(id)),
      });
    },
    FailedList: ($) =>
      $.evolve({
        list: () => List.RelayOff(),
        code: (code) => ended(code, restarted),
        asking: () => null,
        revoking: () => [],
      }),
    PressedNewCode: ($) =>
      $.model.code._tag === "Making"
        ? $.model
        : $.evolve({ code: () => Code.Making({ ended: null }) }).run(
            Offer.make().pipe(
              Command.match({
                onSuccess: (offered) => Message.Offered(offered),
                onFailure: (refusal) => Message.FailedOffer(refusal),
              }),
            ),
          ),
    Offered: ($, { link, expiresAt }) =>
      $.evolve({
        code: (code) =>
          code._tag === "Making" && code.ended !== null
            ? Code.Ended({ why: code.ended })
            : Code.Shown({ link, expiresAt, copy: CopyState.NotCopied() }),
      }),
    FailedOffer: ($, refusal) => $.evolve({ code: () => Code.Refused(refusal) }),
    Expired: ($, { expiresAt }) =>
      $.evolve({
        code: (code) =>
          code._tag === "Shown" && code.expiresAt === expiresAt ? ended(code, expired) : code,
      }),
    PressedCopy: ($) => {
      const { code } = $.model;
      if (code._tag !== "Shown") return $.model;
      const { link, expiresAt } = code;
      return $.run(
        Copy.make({ link }).pipe(
          Command.match({
            onSuccess: () => Message.EndedCopy({ expiresAt, copy: CopyState.Copied() }),
            onFailure: (reason) =>
              Message.EndedCopy({ expiresAt, copy: CopyState.FailedCopy({ reason }) }),
          }),
        ),
      );
    },
    EndedCopy: ($, { expiresAt, copy }) =>
      $.evolve({
        code: (code) =>
          code._tag === "Shown" && code.expiresAt === expiresAt
            ? Code.Shown({ ...code, copy })
            : code,
      }),
    PressedRevoke: ($, { id }) =>
      $.model.revoking.some((each) => each.id === id && each.failed === null)
        ? $.model
        : $.evolve({
            asking: () => id,
            revoking: (all) => all.filter((each) => each.id !== id),
          }).run(HtmlCommand.focus(Cancel, () => Component.noop)),
    Cancelled: ($) => $.evolve({ asking: () => null }),
    Confirmed: ($, { id }) =>
      $.model.asking === id
        ? $.evolve({
            asking: () => null,
            revoking: (all) => [...all, { id, failed: null }],
          }).run(
            Revoke.make({ id }).pipe(
              Command.match({
                onSuccess: () => Message.Revoked(),
                onFailure: (reason) => Message.FailedRevoke({ id, reason }),
              }),
            ),
          )
        : $.model,
    Revoked: ($) => $.evolve({ code: (code) => ended(code, revoked) }),
    FailedRevoke: ($, { id, reason }) =>
      $.evolve({
        revoking: (all) => all.map((each) => (each.id === id ? { id, failed: reason } : each)),
      }),
  },
  subscriptions: ({ model: { code } }) => [
    Subscription.make("lists", lists),
    ...(code._tag === "Shown" ? [Subscription.make("expiry", code.expiresAt, expiryOf)] : []),
  ],
  view: (h, model) =>
    h.div.class(styles.page).children(
      List.match(model.list, {
        Loading: () => h.p.class(styles.muted).children("Loading…"),
        RelayOff: () =>
          settingsHelp(h, "A phone reaches pico through a relay, and pico/relay is not on."),
        Listed: ({ phones }) => [
          pairing(h, model.code),
          h.section
            .class(styles.part)
            .attr("aria-label", "Paired phones")
            .children(
              h.h2.class(styles.heading).children("Paired phones"),
              phones.length === 0
                ? h.p.class(styles.muted).children("No phones paired")
                : h.ul
                    .class(styles.phones)
                    .children(phones.map((phone) => phoneItem(h, phone, model))),
            ),
        ],
      }),
    ),
});
