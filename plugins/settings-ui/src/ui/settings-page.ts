import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import * as Subscription from "effect/ui/Subscription";
import { Daemon } from "@usepico/ui/client";
import { Settings } from "../api.ts";
import { barView } from "./bar-view.ts";
import { commit, focus, type Keeping, take } from "./commit.ts";
import { backNotice, commandsOver, kept, poll, rows, secretRows, Wait } from "./data.ts";
import { draftFor } from "./derive.ts";
import { added, afterEdit, draftOf, itemEdited, removed, renamed } from "./model/draft.ts";
import { without } from "./model/keyed.ts";
import * as Secrets from "./model/secrets.ts";
import { settingsRecord } from "./model/stored.ts";
import { rootView } from "./root-view.ts";
import { settingChanges, settingsPane } from "./settings-view.ts";
import { settingsShownOf } from "./shown.ts";
import {
  initialBase,
  RowsState,
  SecretsState,
  SettingsMessage as Message,
  SettingsModel as Model,
} from "./state.ts";
import { ControlMap, controls, type Supplied, suppliedOf } from "./supplied.ts";
import { calm, saveFailed } from "./transition/outcome.ts";
import { withSecrets } from "./transition/secrets.ts";
import { edited, listed, refused, saved, send } from "./transition/settings.ts";
import {
  noticeEnded,
  polled,
  restartFailed,
  restartKept,
  restartPressed,
} from "./transition/restart.ts";

interface Stepping {
  readonly model: Model;
  readonly queries: { readonly controls: AsyncResult.AsyncResult<Supplied, never> };
}

const shownNow = ($: Stepping) => settingsShownOf($.model, suppliedOf($.queries.controls));

const entryOf = ($: Stepping, key: string) =>
  shownNow($).entries.find(({ row }) => row.key === key);

const initial = (): Model => {
  const { drafts, count } = settingsRecord.load();
  return {
    ...initialBase(count),
    drafts,
    problems: {},
    sent: {},
    secrets: SecretsState.Loading(),
    secretEdits: {},
    secretSends: 0,
    secretsTicket: 0,
  };
};

const viewOver = (link: Daemon["Service"]) => {
  const { SaveSettings, SaveSecret, ListSecrets, Restart } = commandsOver(link);

  // Sets the next model, and keeps the drafts and how many of them count as changes where the window's other
  // tabs and the tab's title read them.
  const keepingOf = ($: Stepping): Keeping<Model, Model["drafts"]> => ({
    held: (model) => model.drafts,
    count: (model) => settingsShownOf(model, suppliedOf($.queries.controls)).changes,
    keep: (drafts, count) =>
      settingsRecord.keep({ drafts: drafts ?? settingsRecord.load().drafts, count }),
  });
  const put = <S>($: Stepping & { readonly set: (model: Model) => S }, next: Model): S =>
    commit($, next, keepingOf($));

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
        return put($, polled($.model, heard));
      },
      Kept: ($) => {
        const next = restartKept($.model);
        const { drafts, count } = settingsRecord.load();
        const model =
          JSON.stringify(drafts) === JSON.stringify(next.drafts)
            ? next
            : {
                ...next,
                drafts,
                problems: Object.fromEntries(
                  Object.entries(next.problems).filter(([key]) => Object.hasOwn(drafts, key)),
                ),
              };
        return take($, { ...model, counted: count }, keepingOf($));
      },
      Recounted: ($) => put($, $.model),
      Listed: ($, { rows: fresh }) =>
        put($, listed($.model, fresh, suppliedOf($.queries.controls))),
      ListFailed: ($, { text }) =>
        $.model.rows._tag === "Listed"
          ? $.model
          : put($, { ...$.model, rows: RowsState.Failed({ text }) }),
      SecretsListed: ($, { rows: fresh, ticket }) => $.set(withSecrets($.model, fresh, ticket)),
      SecretsListFailed: ($, { text }) =>
        $.model.secrets._tag === "Listed"
          ? $.model
          : $.set({ ...$.model, secrets: SecretsState.Failed({ text }) }),
      OpenedSecret: ($, { key }) =>
        $.set({
          ...$.model,
          secretEdits: Secrets.opened($.model.secretEdits, key),
        }).run(focus($.model, `secret:${key}`)),
      TypedSecret: ($, { key, text }) =>
        $.set({
          ...$.model,
          secretEdits: Secrets.typed($.model.secretEdits, key, text),
        }),
      CancelledSecret: ($, { key }) =>
        $.set({
          ...$.model,
          secretEdits: Secrets.cancelled($.model.secretEdits, key),
        }).run(focus($.model, `secret:${key}:open`)),
      PressedSaveSecret: ($, { key }) => {
        const id = $.model.secretSends + 1;
        const { edits, send } = Secrets.saving($.model.secretEdits, key, id);
        return send === undefined
          ? $.model
          : $.set({ ...$.model, secretEdits: edits, secretSends: id }).run(
              SaveSecret.make({ key, value: send.value, id }),
            );
      },
      PressedRemoveSecret: ($, { key }) => {
        const id = $.model.secretSends + 1;
        const { edits, send } = Secrets.removing($.model.secretEdits, key, id);
        return send === undefined
          ? $.model
          : $.set({ ...$.model, secretEdits: edits, secretSends: id }).run(
              SaveSecret.make({ key, value: send.value, id }),
            );
      },
      SavedSecret: ($, { key, id, rows: fresh, ticket }) => {
        const current = Secrets.isInFlight($.model.secretEdits, key, id);
        const edits = Secrets.answered($.model.secretEdits, key, id);
        const next = withSecrets({ ...$.model, secretEdits: edits }, fresh, ticket);
        const after = $.set(next);
        const focused =
          current && !Object.hasOwn(edits, key)
            ? after.run(focus($.model, `secret:${key}:open`))
            : after;
        return fresh === null ? focused.run(ListSecrets.make({})) : focused;
      },
      FailedSecret: ($, { key, id, text, rows: fresh, ticket }) => {
        const current = Secrets.isInFlight($.model.secretEdits, key, id);
        const next = withSecrets(
          {
            ...$.model,
            secretEdits: Secrets.failed($.model.secretEdits, key, id, text),
          },
          fresh,
          ticket,
        );
        const after = $.set(next);
        const focused = current
          ? after.run(
              focus(
                $.model,
                $.model.secretEdits[key]?.typing === true ? `secret:${key}` : `secret:${key}:open`,
              ),
            )
          : after;
        return fresh === null ? focused.run(ListSecrets.make({})) : focused;
      },
      Found: ($, { text }) => $.set({ ...$.model, find: text }),
      ClearedFind: ($) => $.set({ ...$.model, find: "" }).run(focus($.model, "find")),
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
          drafts:
            draft === undefined
              ? without($.model.drafts, key)
              : { ...$.model.drafts, [key]: draft },
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome),
        }).run(focus($.model, $.model.review ? "bar:review" : key));
      },
      Reset: ($, { key }) => {
        const entry = entryOf($, key);
        if (entry === undefined) return $.model;
        return put($, {
          ...$.model,
          drafts: { ...$.model.drafts, [key]: draftOf(entry.control, entry.row.default) },
          problems: without($.model.problems, key),
          outcome: calm($.model.outcome),
        }).run(focus($.model, key));
      },
      ToggledReview: ($) => $.set({ ...$.model, review: !$.model.review }),
      PressedDiscard: ($) =>
        put($, {
          ...$.model,
          drafts: {},
          problems: {},
          outcome: calm($.model.outcome),
          review: false,
        }).run(focus($.model, null)),
      PressedSave: ($) => {
        const model = $.model;
        if (model.link === "down" || model.restart === "restarting") return model;
        if (model.outcome._tag === "Saving") return model;
        const shown = shownNow($);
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
      SaveFailed: ($, { text, unanswered }) =>
        put($, { ...saveFailed($.model, text, unanswered), sent: {} }),
      PressedRestart: ($) => {
        const next = restartPressed($.model, shownNow($).changes);
        return next === null ? $.model : put($, next).run(Restart.make({}));
      },
      RestartFailed: ($, { text }) => put($, restartFailed($.model, text)),
      NoticeEnded: ($, { what }) => put($, noticeEnded($.model, what)),
    },
    subscriptions: ({ model, queries }) => [
      model.restart === "back" && Subscription.make("back-notice", "back", () => backNotice),
      // Starts again with each set of controls the hook supplies, and tells the page to count its changes
      // under them, which no update does when only the controls arrive.
      Subscription.make("controls", JSON.stringify(suppliedOf(queries.controls)), () =>
        Stream.make(Message.Recounted()),
      ),
      Subscription.make("poll", poll(link)),
      Subscription.make("rows", rows(link)),
      Subscription.make("secrets", secretRows(link)),
      Subscription.make("kept", kept),
    ],
    view: (h, model) => {
      const shown = settingsShownOf(model, suppliedOf(h.queries.controls));
      return rootView(h, Message, model).children(
        settingsPane(h, model, shown),
        barView(h, Message, model, shown.bar, shown.listed, settingChanges(h, model, shown)),
      );
    },
  });
};

export const settingsPage = Layer.unwrap(
  Effect.map(Daemon, (link) => Settings.toLayer(viewOver(link))),
).pipe(Layer.provide(controls));
