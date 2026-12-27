import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as Subscription from "effect/ui/Subscription";
import { Daemon } from "@usepico/ui/client";
import { Settings, SettingsUi } from "../api.ts";
import { barView } from "./bar-view.ts";
import { commandsOver, Focus, kept, poll, rows, Wait } from "./data.ts";
import { draftFor } from "./derive.ts";
import { Message } from "./state.ts";
import type { Outcome } from "./model/bar.ts";
import { added, afterEdit, draftOf, itemEdited, removed, renamed } from "./model/draft.ts";
import { keep, keepRestarting, load, type Unsaved } from "./model/stored.ts";
import { pluginsPane } from "./plugins-view.ts";
import { settingsPane } from "./settings-view.ts";
import styles from "./settings.module.css";
import { shownOf } from "./shown.ts";
import { initial, Model } from "./state.ts";
import { tabs } from "./tabs-view.ts";
import { calm, settled } from "./transition/outcome.ts";
import { without } from "./model/keyed.ts";
import { chose, polled, switched, toSwitch, undone } from "./transition/plugins.ts";
import { edited, listed, refused, saved, send } from "./transition/settings.ts";

class ControlMap extends Query.StreamService<ControlMap>()("pico/settings-ui/Controls", {
  args: {},
  success: Schema.Record(Schema.String, Schema.String),
  error: Schema.Never,
}) {}

// The controls hook's value, run again each time the UI plugins change.
const controls = ControlMap.toLayer(
  Effect.map(
    SettingsUi.hooks.controls.runner,
    (run) => () => run(Stream.succeed<Readonly<Record<string, string>>>({})),
  ),
);

type Supplied = Readonly<Record<string, string>>;

const suppliedOf = (result: AsyncResult.AsyncResult<Supplied, never>) =>
  Option.getOrElse(AsyncResult.value(result), (): Supplied => ({}));

const unsavedOf = (model: Model): Unsaved => ({ drafts: model.drafts, chosen: model.chosen });

interface Stepping {
  readonly model: Model;
  readonly queries: { readonly controls: AsyncResult.AsyncResult<Supplied, never> };
}

const shownNow = ($: Stepping) => shownOf($.model, suppliedOf($.queries.controls));

const entryOf = ($: Stepping, key: string) =>
  shownNow($).entries.find(({ row }) => row.key === key);

const gone = (outcome: Outcome): Outcome => (outcome._tag === "Saved" ? { _tag: "None" } : outcome);

const focus = (model: Model, field: string) => Focus.make({ root: model.id, field });

// Sets the next model, and keeps what it changes in what is unsaved or in the restart at once, in the update
// that made the change, so that a reload right after an edit finds it, and so that every Settings tab of the
// window shows the same changes.
const put = <S>(
  $: { readonly model: Model; readonly set: (model: Model) => S },
  next: Model,
): S => {
  const { model } = $;
  if (JSON.stringify(unsavedOf(next)) !== JSON.stringify(unsavedOf(model))) keep(unsavedOf(next));
  if ((next.restart === "restarting") !== (model.restart === "restarting"))
    keepRestarting(next.restart === "restarting");
  return $.set(next);
};

const viewOver = (link: Daemon["Service"]) => {
  const { SaveSettings, SavePlugins, Restart } = commandsOver(link);

  return Html.component({
    name: "SettingsPage",
    props: Settings.props,
    model: Model,
    message: Message,
    queries: { controls: { query: ControlMap, args: () => ({}) } },
  }).make({
    init: initial,
    update: {
      Polled: ($, heard) => {
        const { model, back } = polled($.model, heard);
        return back ? put($, model).run(Wait.make({ what: "back" })) : put($, model);
      },
      Kept: ($) => {
        const stored = load();
        const model = $.model;
        const restarting = stored.restarting && model.restart === "none";
        if (
          !restarting &&
          JSON.stringify(unsavedOf(model)) === JSON.stringify({ drafts: stored.drafts, chosen: stored.chosen })
        )
          return model;
        return $.set({
          ...model,
          drafts: stored.drafts,
          chosen: stored.chosen,
          problems: Object.fromEntries(
            Object.entries(model.problems).filter(([key]) => Object.hasOwn(stored.drafts, key)),
          ),
          restart: restarting ? "restarting" : model.restart,
          sawDown: restarting ? false : model.sawDown,
          waited: restarting ? 0 : model.waited,
        });
      },
      Listed: ($, { rows: fresh }) => put($, listed($.model, fresh, suppliedOf($.queries.controls))),
      ListFailed: ($, { text }) =>
        $.model.rows._tag === "Listed"
          ? $.model
          : $.evolve({ rows: () => ({ _tag: "Failed" as const, text }) }),
      ChoseTab: ($, { page }) =>
        put($, { ...$.model, page, review: false }).run(focus($.model, `tab:${page}`)),
      Found: ($, { page, text }) =>
        put($, { ...$.model, finds: { ...$.model.finds, [page]: text } }),
      ClearedFind: ($, { page }) =>
        put($, { ...$.model, finds: { ...$.model.finds, [page]: "" } }).run(
          focus($.model, `find:${page}`),
        ),
      Edited: ($, { key, item, draft }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        const current = draftFor(entry, $.model.drafts);
        const next =
          item === null
            ? draft
            : draft.t === "list" || draft.t === "dict"
              ? current
              : itemEdited(current, item, draft);
        return put($, edited($.model, key, next, afterEdit($.model.problems[key] ?? [], item)));
      },
      Added: ($, { key }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        const next = added(entry.control, draftFor(entry, $.model.drafts));
        const last = next.t === "list" || next.t === "dict" ? next.items.at(-1) : undefined;
        const field =
          last === undefined ? key : `${key}#${last.id}${next.t === "dict" ? ":name" : ""}`;
        return put($, edited($.model, key, next, $.model.problems[key] ?? [])).run(
          focus($.model, field),
        );
      },
      Removed: ($, { key, id }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        const next = removed(draftFor(entry, $.model.drafts), id);
        return put($, edited($.model, key, next, afterEdit($.model.problems[key] ?? [], id))).run(
          focus($.model, `${key}#add`),
        );
      },
      Renamed: ($, { key, id, name }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        return put($, edited($.model, key, renamed(draftFor(entry, $.model.drafts), id, name), []));
      },
      Undone: ($, { key }) => {
        const entry = entryOf($, key);
        // A value the save in flight sets is a change from what pico has until it answers.
        const draft =
          entry !== undefined && Object.hasOwn($.model.sent, key)
            ? draftOf(entry.control, entry.row.value)
            : undefined;
        return put($, {
          ...$.model,
          drafts: draft === undefined ? without($.model.drafts, key) : { ...$.model.drafts, [key]: draft },
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome, "settings"),
        }).run(focus($.model, $.model.review ? "bar:review" : key));
      },
      Reset: ($, { key }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        return put($, {
          ...$.model,
          drafts: { ...$.model.drafts, [key]: draftOf(entry.control, entry.row.default) },
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome, "settings"),
        }).run(focus($.model, key));
      },
      Flipped: ($, { package: pkg, on }) => {
        const model = chose($.model, pkg, on);
        return model === null ? $.model : put($, model);
      },
      UndonePlugin: ($, { package: pkg }) => {
        const model = undone($.model, pkg);
        return model === null
          ? $.model
          : put($, model).run(focus($.model, $.model.review ? "bar:review" : `plugin:${pkg}`));
      },
      ToggledReview: ($) => put($, { ...$.model, review: !$.model.review }),
      PressedDiscard: ($) => {
        const model = $.model;
        if (model.outcome[model.page]._tag === "Saving") return model;
        const next: Model =
          model.page === "settings"
            ? {
                ...model,
                drafts: {},
                problems: {},
                outcome: calm(model.outcome, "settings"),
                review: false,
              }
            : { ...model, chosen: {}, outcome: calm(model.outcome, "plugins"), review: false };
        return put($, next).run(focus($.model, `tab:${model.page}`));
      },
      PressedSave: ($) => {
        const model = $.model;
        if (model.link === "down" || model.restart === "restarting") return model;
        if (model.outcome[model.page]._tag === "Saving") return model;
        const shown = shownNow($);
        if (model.page === "plugins") {
          const sentPlugins = toSwitch(model, shown);
          if (sentPlugins === null) return model;
          return put($, {
            ...model,
            sentPlugins,
            review: false,
            outcome: settled(model.outcome, "plugins", { _tag: "Saving" }),
          }).run(SavePlugins.make({ changes: sentPlugins }));
        }
        if (shown.changed.length === 0) return model;
        const outgoing = send(model, shown);
        if (outgoing.refused !== undefined) {
          const { model: next, field } = outgoing.refused;
          const step = put($, next);
          return field === null ? step : step.run(focus($.model, field));
        }
        const { model: next, set, reset } = outgoing.sending;
        return put($, next).run(SaveSettings.make({ set, reset }));
      },
      SavedSettings: ($, { rows: fresh }) =>
        put($, saved($.model, fresh, shownNow($))).run(Wait.make({ what: "saved" })),
      RefusedSettings: ($, { problems }) => {
        const { model, field } = refused($.model, problems, shownNow($));
        const step = put($, model);
        return field === null ? step : step.run(focus($.model, field));
      },
      SwitchedPlugins: ($, { switches }) =>
        put($, switched($.model, switches)).run(Wait.make({ what: "saved" })),
      RefusedSwitch: ($, { message }) =>
        put($, {
          ...$.model,
          sentPlugins: {},
          outcome: settled($.model.outcome, "plugins", {
            _tag: "Refused",
            message: `Nothing was saved. ${message}`,
          }),
        }),
      SaveFailed: ($, { page, text, unanswered }) =>
        put($, {
          ...$.model,
          sent: page === "settings" ? {} : $.model.sent,
          sentPlugins: page === "plugins" ? {} : $.model.sentPlugins,
          outcome: settled(
            $.model.outcome,
            page,
            unanswered
              ? { _tag: "Unanswered" }
              : { _tag: "Refused", message: `Nothing was saved. ${text}` },
          ),
        }),
      PressedRestart: ($) => {
        const model = $.model;
        const shown = shownNow($);
        if (model.link === "down" || model.restart !== "none" || shown.waiting === 0) return model;
        const changes =
          model.page === "settings" ? shown.changed.length : shown.changedSwitches.length;
        if (changes > 0) return model;
        return put($, {
          ...model,
          restart: "restarting",
          sawDown: false,
          waited: 0,
          outcome: settled(model.outcome, model.page, { _tag: "None" }),
        }).run(Restart.make({}));
      },
      RestartFailed: ($, { text }) =>
        put($, {
          ...$.model,
          restart: "none",
          outcome: settled($.model.outcome, $.model.page, {
            _tag: "Refused",
            message: `pico did not restart. ${text}`,
          }),
        }),
      NoticeEnded: ($, { what }) =>
        what === "back"
          ? put($, { ...$.model, restart: $.model.restart === "back" ? "none" : $.model.restart })
          : put($, {
              ...$.model,
              outcome: {
                settings: gone($.model.outcome.settings),
                plugins: gone($.model.outcome.plugins),
              },
            }),
    },
    subscriptions: () => [
      Subscription.make("poll", poll(link)),
      Subscription.make("rows", rows(link)),
      Subscription.make("kept", kept),
    ],
    view: (h, model) => {
      const shown = shownOf(model, suppliedOf(h.queries.controls));
      return h.div
        .class(styles.root)
        .attrs({ "data-settings-ui": model.id, tabindex: "-1" })
        .on(
          "keydown",
          (press) => {
            if ((press.meta || press.ctrl) && press.key.toLowerCase() === "s")
              return Message.PressedSave();
            if (press.key === "Escape" && model.review) return Message.ToggledReview();
            return undefined;
          },
          { preventDefault: true },
        )
        .children(
          tabs(h, model, shown),
          model.page === "settings" ? settingsPane(h, model, shown) : pluginsPane(h, model, shown),
          barView(h, model, shown),
        );
    },
  });
};

export const page = Layer.unwrap(
  Effect.map(Daemon, (link) => Settings.toLayer(viewOver(link))),
).pipe(Layer.provide(controls));
