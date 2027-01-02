import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Html from "effect/ui/html/Html";
import * as Subscription from "effect/ui/Subscription";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import * as Stream from "effect/Stream";
import { Plugins } from "../api.ts";
import { barView } from "./bar-view.ts";
import { commit, focus, type Keeping, take } from "./commit.ts";
import { backNotice, commandsOver, kept, poll, rows, Wait } from "./data.ts";
import { pluginsRecord } from "./model/stored.ts";
import { pluginChanges, pluginsPane } from "./plugins-view.ts";
import { rootView } from "./root-view.ts";
import { pluginsShownOf } from "./shown.ts";
import {
  initialBase,
  PluginsMessage as Message,
  PluginsModel as Model,
  RowsState,
} from "./state.ts";
import { calm, refused, saveFailed, saving } from "./transition/outcome.ts";
import { chose, prunedChoices, switched, toSwitch, undone } from "./transition/plugins.ts";
import {
  noticeEnded,
  polled,
  restartFailed,
  restartKept,
  restartPressed,
} from "./transition/restart.ts";

const initial = (): Model => {
  const { chosen, count } = pluginsRecord.load();
  return { ...initialBase(count), chosen, sent: {}, failures: [] };
};

const viewOver = (
  link: Daemon["Service"],
  failures: Stream.Stream<ReadonlyArray<UiPlugin.LoadFailure>>,
) => {
  const { SavePlugins, Restart } = commandsOver(link);

  // Sets the next model, and keeps the choices and how many of them count as changes where the window's other
  // tabs and the tab's title read them.
  const keeping: Keeping<Model, Model["chosen"]> = {
    held: (model) => model.chosen,
    count: (model) => pluginsShownOf(model).changes,
    keep: (chosen, count) =>
      pluginsRecord.keep({ chosen: chosen ?? pluginsRecord.load().chosen, count }),
  };
  const put = <S>(
    $: { readonly model: Model; readonly set: (model: Model) => S },
    next: Model,
  ): S => commit($, next, keeping);

  return Html.component({
    name: "PluginsPage",
    props: Plugins.props,
    model: Model,
    message: Message,
  }).make({
    init: initial,
    update: {
      Polled: ($, heard) => {
        const model = polled($.model, heard);
        return put($, { ...model, chosen: prunedChoices(model) });
      },
      Kept: ($) => {
        const next = restartKept($.model);
        const { chosen, count } = pluginsRecord.load();
        const model =
          JSON.stringify(chosen) === JSON.stringify(next.chosen) ? next : { ...next, chosen };
        return take($, { ...model, counted: count }, keeping);
      },
      Listed: ($, { rows: fresh }) =>
        $.set({ ...$.model, rows: RowsState.Listed({ rows: fresh }) }),
      ListFailed: ($, { text }) =>
        $.model.rows._tag === "Listed"
          ? $.model
          : $.evolve({ rows: () => RowsState.Failed({ text }) }),
      Found: ($, { text }) => $.set({ ...$.model, find: text }),
      ClearedFind: ($) => $.set({ ...$.model, find: "" }).run(focus($.model, "find")),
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
      ToggledReview: ($) => $.set({ ...$.model, review: !$.model.review }),
      PressedDiscard: ($) =>
        put($, { ...$.model, chosen: {}, outcome: calm($.model.outcome), review: false }).run(
          focus($.model, null),
        ),
      PressedSave: ($) => {
        const model = $.model;
        if (model.link === "down" || model.restart === "restarting") return model;
        if (model.outcome._tag === "Saving") return model;
        const sent = toSwitch(model);
        if (sent === null) return model;
        return put($, { ...model, sent, review: false, outcome: saving }).run(
          SavePlugins.make({ changes: sent }),
        );
      },
      SwitchedPlugins: ($, { switches }) =>
        put($, switched($.model, switches)).run(Wait.make({ what: "saved" })),
      RefusedSwitch: ($, { message }) =>
        put($, {
          ...$.model,
          sent: {},
          outcome: refused(`Nothing was saved. ${message}`),
        }),
      SaveFailed: ($, { text, unanswered }) =>
        put($, { ...saveFailed($.model, text, unanswered), sent: {} }),
      PressedRestart: ($) => {
        const next = restartPressed($.model, pluginsShownOf($.model).changes);
        return next === null ? $.model : put($, next).run(Restart.make({}));
      },
      RestartFailed: ($, { text }) => put($, restartFailed($.model, text)),
      NoticeEnded: ($, { what }) => put($, noticeEnded($.model, what)),
      FailedToLoad: ($, { failures: failed }) => $.set({ ...$.model, failures: failed }),
    },
    subscriptions: ({ model }) => [
      model.restart === "back" && Subscription.make("back-notice", "back", () => backNotice),
      Subscription.make("poll", poll(link)),
      Subscription.make("rows", rows(link)),
      Subscription.make("kept", kept),
      Subscription.make(
        "failures",
        failures.pipe(Stream.map((list) => Message.FailedToLoad({ failures: list }))),
      ),
    ],
    view: (h, model) => {
      const shown = pluginsShownOf(model);
      return rootView(h, Message, model).children(
        pluginsPane(h, model, shown),
        barView(h, Message, model, shown.bar, shown.listed, pluginChanges(h, model, shown)),
      );
    },
  });
};

export const pluginsPage = Layer.unwrap(
  Effect.gen(function* () {
    return Plugins.toLayer(viewOver(yield* Daemon, yield* UiPlugin.LoadFailures));
  }),
);
