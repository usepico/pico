import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Tabs, UiPlugin } from "@usepico/ui/client";
import { baseBindings, KeysBar, KeysUi } from "../api.ts";
import { systemNow } from "../keys.ts";
import { commandOf, groupsOf, hintOf, type Known } from "../view.ts";
import styles from "./keys.module.css";
import { showKeys, shows } from "./show.ts";

const noticeFor = "3 seconds";

const Message = UiSchema.TaggedEnum({
  Synced: {
    groups: Schema.Array(
      Schema.Struct({
        sidebar: Schema.NullOr(Schema.String),
        title: Schema.String,
        rows: Schema.Array(Schema.Struct({ label: Schema.String, key: Schema.String })),
      }),
    ),
    chosen: Schema.NullOr(Schema.String),
  },
  Pressed: { command: Schema.String },
  Ran: {},
  Failed: { text: Schema.String },
  Dismissed: {},
  Opened: {},
  Closed: {},
});

class Run extends Command.Service<Run>()("pico/keys-ui/Run", {
  args: { command: Schema.String },
  success: Message,
}) {}

const runs = Run.toLayer(
  UiPlugin.Loaded.useSync(
    (loaded) =>
      ({ command }) =>
        Stream.runHead(loaded.changes).pipe(
          Effect.map(
            Option.flatMap(({ commands }) =>
              Option.fromNullishOr(commands.find(({ id }) => id === command)),
            ),
          ),
          Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: ({ run }) => run })),
          Effect.match({
            onSuccess: () => Message.Ran(),
            onFailure: ({ message }) => Message.Failed({ text: message }),
          }),
          Effect.catchDefect(() => Effect.succeed(Message.Ran())),
        ),
  ),
);

const keys = Stream.unwrap(
  Effect.gen(function* () {
    const loaded = yield* UiPlugin.Loaded;
    const { all } = yield* Tabs;
    const latest = Effect.runSyncExitWith(yield* Effect.context<never>());
    const resolve = yield* KeysUi.hooks.bindings.runner;
    const bindings = resolve(Stream.succeed(baseBindings));
    return Stream.callback<typeof Message.Type>((queue) =>
      Effect.gen(function* () {
        let known: Known = { bindings: [], labels: new Map(), sidebars: [] };
        const chosenNow = () => {
          const shown = latest(Stream.runHead(all));
          return Exit.isFailure(shown)
            ? undefined
            : Option.match(shown.value, {
                onNone: () => null,
                onSome: ({ sidebar }) => sidebar?.feature ?? null,
              });
        };
        const onKey = (event: KeyboardEvent) => {
          if (event.defaultPrevented) return;
          const chosen = chosenNow();
          if (chosen === undefined) return;
          const command = commandOf(known, chosen, event, systemNow());
          if (command === undefined) return;
          event.preventDefault();
          if (!event.repeat) {
            for (const open of document.querySelectorAll(":popover-open"))
              if (open instanceof HTMLElement) open.hidePopover();
            Queue.offerUnsafe(queue, Message.Pressed({ command }));
          }
        };
        const onPoint = (event: Event) => {
          const button =
            event.target instanceof Element ? event.target.closest("[data-command]") : null;
          const chosen = chosenNow();
          if (!(button instanceof HTMLElement) || chosen === undefined) return;
          const hint = hintOf(known, chosen, button.dataset["command"] ?? "", systemNow());
          if (hint === undefined) button.removeAttribute("title");
          else button.title = hint;
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            document.addEventListener("keydown", onKey);
            document.addEventListener("pointerover", onPoint);
            document.addEventListener("focusin", onPoint);
          }),
          () =>
            Effect.sync(() => {
              document.removeEventListener("keydown", onKey);
              document.removeEventListener("pointerover", onPoint);
              document.removeEventListener("focusin", onPoint);
            }),
        );
        yield* Stream.zipLatestAll(bindings, loaded.changes, all).pipe(
          Stream.runForEach(([bound, { commands, sidebars }, tabs]) =>
            Effect.sync(() => {
              known = {
                bindings: bound,
                labels: new Map(commands.map(({ id, label }) => [id, label] as const)),
                sidebars,
              };
              Queue.offerUnsafe(
                queue,
                Message.Synced({
                  groups: groupsOf(known, systemNow()),
                  chosen: tabs.sidebar?.feature ?? null,
                }),
              );
            }),
          ),
        );
      }),
    );
  }),
);

type H = Html.H<typeof Message.Type>;

const keyboard = (h: H) =>
  h.svg
    .class(styles.icon)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.rect.attrs({ width: "20", height: "16", x: "2", y: "4", rx: "2" }),
      ...[
        "M6 8h.01",
        "M10 8h.01",
        "M14 8h.01",
        "M18 8h.01",
        "M8 12h.01",
        "M12 12h.01",
        "M16 12h.01",
        "M7 16h10",
      ].map((d) => h.path.key(d).attr("d", d)),
    );

export const KeysView = Html.component({
  name: "Keys",
  props: KeysBar.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    groups: Schema.Array(
      Schema.Struct({
        sidebar: Schema.NullOr(Schema.String),
        title: Schema.String,
        rows: Schema.Array(Schema.Struct({ label: Schema.String, key: Schema.String })),
      }),
    ),
    chosen: Schema.NullOr(Schema.String),
    // The line that says why a command did not act, and how many there have been, which keys its timer.
    notice: Schema.NullOr(Schema.String),
    notices: Schema.Int,
  }),
  message: Message,
})
  .make({
    init: () => ({ open: false, groups: [], chosen: null, notice: null, notices: 0 }),
    update: {
      Synced: ($, { groups, chosen }) => $.evolve({ groups: () => groups, chosen: () => chosen }),
      Pressed: ($, { command }) => $.run(Run.make({ command })),
      Ran: ($) => $.model,
      Failed: ($, { text }) => $.evolve({ notice: () => text, notices: (n) => n + 1 }),
      Dismissed: ($) => $.evolve({ notice: () => null }),
      Opened: ($) => $.evolve({ open: () => true }),
      Closed: ($) => $.evolve({ open: () => false }),
    },
    subscriptions: ({ model }) => [
      Subscription.make("keys", keys),
      Subscription.make("shows", shows.pipe(Stream.map(() => Message.Opened()))),
      model.notice === null
        ? null
        : Subscription.make("notice", model.notices, () =>
            Stream.fromEffect(Effect.sleep(noticeFor).pipe(Effect.as(Message.Dismissed()))),
          ),
    ],
    view: (h, model) =>
      h.div.class(styles.bar).children(
        h.button
          .class(styles.button)
          .attrs({
            type: "button",
            "aria-label": showKeys.label,
            "aria-haspopup": "dialog",
            "data-command": showKeys.id,
          })
          .on("click", Message.Opened())
          .children(keyboard(h)),
        h.p
          .class(styles.toast, model.notice === null && styles.hidden)
          .attr("role", "status")
          .children(model.notice ?? ""),
        h.dialog
          .modal(model.open)
          .class(styles.sheet)
          .attr("aria-labelledby", h.id("title"))
          .on("cancel", Message.Closed())
          .children(
            h.h2.id(h.id("title")).class(styles.heading).children("Keyboard shortcuts"),
            h.div.class(styles.columns).children(
              model.groups.map((group) =>
                h.section
                  .key(group.sidebar ?? "everywhere")
                  .class(styles.group)
                  .children(
                    h.h3.children(
                      group.title,
                      group.sidebar !== null &&
                        group.sidebar === model.chosen &&
                        h.span.class(styles.now).children(" showing now"),
                    ),
                    h.ul.children(
                      group.rows.map((row) =>
                        h.li
                          .key(row.key)
                          .class(styles.row)
                          .children(h.span.children(row.label), h.kbd.children(row.key)),
                      ),
                    ),
                  ),
              ),
            ),
          ),
      ),
  })
  .pipe(Component.provide(runs));
