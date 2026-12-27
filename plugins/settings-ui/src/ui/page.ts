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
import { commandsOver, Focus, poll, rows, Wait } from "./data.ts";
import { draftFor } from "./derive.ts";
import { Message } from "./message.ts";
import type { Outcome } from "./model/bar.ts";
import { added, afterEdit, draftOf, itemEdited, removed, renamed } from "./model/draft.ts";
import { save as keep } from "./model/stored.ts";
import { pluginsPane } from "./plugins-view.ts";
import { settingsPane } from "./settings-view.ts";
import styles from "./settings.module.css";
import { shownOf } from "./shown.ts";
import { initial, Model } from "./state.ts";
import { tabs } from "./tabs-view.ts";
import { calm, settled } from "./transition/outcome.ts";
import { without } from "./model/keyed.ts";
import { flipped, polled, switched, toSwitch } from "./transition/plugins.ts";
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

const keptOf = (model: Model) => ({
  drafts: model.drafts,
  chosen: model.chosen,
  restarting: model.restart === "restarting",
});

interface Stepping {
  readonly model: Model;
  readonly queries: { readonly controls: AsyncResult.AsyncResult<Supplied, never> };
}

const shownNow = ($: Stepping) => shownOf($.model, suppliedOf($.queries.controls));

const entryOf = ($: Stepping, key: string) =>
  shownNow($).entries.find(({ row }) => row.key === key);

const gone = (outcome: Outcome): Outcome => (outcome._tag === "Saved" ? { _tag: "None" } : outcome);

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
        return back ? $.set(model).run(Wait.make({ what: "back" })) : $.set(model);
      },
      Listed: ($, { rows: fresh }) => $.set(listed($.model, fresh, suppliedOf($.queries.controls))),
      ListFailed: ($, { text }) =>
        $.model.rows._tag === "Listed"
          ? $.model
          : $.evolve({ rows: () => ({ _tag: "Failed" as const, text }) }),
      ChoseTab: ($, { page }) =>
        $.set({ ...$.model, page, review: false }).run(Focus.make({ field: `tab:${page}` })),
      Found: ($, { page, text }) =>
        $.set({ ...$.model, finds: { ...$.model.finds, [page]: text } }),
      ClearedFind: ($, { page }) =>
        $.set({ ...$.model, finds: { ...$.model.finds, [page]: "" } }).run(
          Focus.make({ field: `find:${page}` }),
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
        return $.set(edited($.model, key, next, afterEdit($.model.problems[key] ?? [], item)));
      },
      Added: ($, { key }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        const next = added(entry.control, draftFor(entry, $.model.drafts));
        const last = next.t === "list" || next.t === "dict" ? next.items.at(-1) : undefined;
        const field =
          last === undefined ? key : `${key}#${last.id}${next.t === "dict" ? ":name" : ""}`;
        return $.set(edited($.model, key, next, $.model.problems[key] ?? [])).run(
          Focus.make({ field }),
        );
      },
      Removed: ($, { key, id }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        const next = removed(draftFor(entry, $.model.drafts), id);
        return $.set(edited($.model, key, next, afterEdit($.model.problems[key] ?? [], id))).run(
          Focus.make({ field: `${key}#add` }),
        );
      },
      Renamed: ($, { key, id, name }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        return $.set(edited($.model, key, renamed(draftFor(entry, $.model.drafts), id, name), []));
      },
      Undone: ($, { key }) =>
        $.set({
          ...$.model,
          drafts: without($.model.drafts, key),
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome, "settings"),
        }).run(Focus.make({ field: $.model.review ? "bar:review" : key })),
      Reset: ($, { key }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        return $.set({
          ...$.model,
          drafts: { ...$.model.drafts, [key]: draftOf(entry.control, entry.row.default) },
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome, "settings"),
        }).run(Focus.make({ field: key }));
      },
      Flipped: ($, { package: pkg, on }) => {
        const model = flipped($.model, pkg, on);
        return model === null ? $.model : $.set(model);
      },
      UndonePlugin: ($, { package: pkg }) =>
        $.set({
          ...$.model,
          chosen: without($.model.chosen, pkg),
          outcome: calm($.model.outcome, "plugins"),
        }).run(Focus.make({ field: $.model.review ? "bar:review" : `plugin:${pkg}` })),
      ToggledReview: ($) => $.set({ ...$.model, review: !$.model.review }),
      PressedDiscard: ($) => {
        const model = $.model;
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
        return $.set(next).run(Focus.make({ field: `tab:${model.page}` }));
      },
      PressedSave: ($) => {
        const model = $.model;
        if (model.link === "down" || model.restart === "restarting") return model;
        if (model.outcome[model.page]._tag === "Saving") return model;
        const shown = shownNow($);
        if (model.page === "plugins") {
          const sentPlugins = toSwitch(model, shown);
          if (sentPlugins === null) return model;
          return $.set({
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
          const step = $.set(next);
          return field === null ? step : step.run(Focus.make({ field }));
        }
        const { model: next, set, reset } = outgoing.sending;
        return $.set(next).run(SaveSettings.make({ set, reset }));
      },
      SavedSettings: ($, { rows: fresh }) =>
        $.set(saved($.model, fresh, shownNow($))).run(Wait.make({ what: "saved" })),
      RefusedSettings: ($, { problems }) => {
        const { model, field } = refused($.model, problems, shownNow($));
        const step = $.set(model);
        return field === null ? step : step.run(Focus.make({ field }));
      },
      SwitchedPlugins: ($, { switches }) =>
        $.set(switched($.model, switches)).run(Wait.make({ what: "saved" })),
      RefusedSwitch: ($, { message }) =>
        $.set({
          ...$.model,
          sentPlugins: {},
          outcome: settled($.model.outcome, "plugins", {
            _tag: "Refused",
            message: `Nothing was saved. ${message}`,
          }),
        }),
      SaveFailed: ($, { page, text, unanswered }) =>
        $.set({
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
        return $.set({
          ...model,
          restart: "restarting",
          sawDown: false,
          waited: 0,
          outcome: settled(model.outcome, model.page, { _tag: "None" }),
        }).run(Restart.make({}));
      },
      RestartFailed: ($, { text }) =>
        $.set({
          ...$.model,
          restart: "none",
          outcome: settled($.model.outcome, $.model.page, {
            _tag: "Refused",
            message: `pico did not restart. ${text}`,
          }),
        }),
      NoticeEnded: ($, { what }) =>
        what === "back"
          ? $.set({ ...$.model, restart: $.model.restart === "back" ? "none" : $.model.restart })
          : $.set({
              ...$.model,
              outcome: {
                settings: gone($.model.outcome.settings),
                plugins: gone($.model.outcome.plugins),
              },
            }),
    },
    subscriptions: ({ model }) => [
      Subscription.make("poll", poll(link)),
      Subscription.make("rows", rows(link)),
      Subscription.make("keep", JSON.stringify(keptOf(model)), () =>
        Stream.fromEffect(Effect.sync(() => keep(keptOf(model)))).pipe(Stream.drain),
      ),
    ],
    view: (h, model) => {
      const shown = shownOf(model, suppliedOf(h.queries.controls));
      return h.div
        .class(styles.root)
        .attr("data-settings-ui", "")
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
