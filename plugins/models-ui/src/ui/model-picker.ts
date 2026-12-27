import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import type { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import { ModelPicker, ModelPickerEvent } from "../api.ts";
import { effortLabel, modelLabel, ReadyModels, readyModels, sameModel } from "../ready-models.ts";
import { levelAfter, levelOf, matching } from "./choices.ts";
import { Reread, Switch } from "./commands.ts";
import { CurrentModel, currentModel } from "./current-model.ts";
import { icon } from "./icons.ts";
import styles from "./model-picker.module.css";
import { idOf, Message, Open, openPicker } from "./open-picker.ts";
import { popup, Search } from "./popup.ts";

const Chip = Html.ref("Chip", "button");

const switchTo = (session: SessionId, model: ModelRef) =>
  Switch.make({ session, model }).pipe(
    Command.match({
      onSuccess: () => Message.Switched(),
      onFailure: (reason) => Message.FailedSwitch({ reason }),
    }),
  );

const focusChip = () => HtmlCommand.focus(Chip, () => Component.noop, { preventScroll: true });

export const ModelPickerView = Html.component({
  name: "ModelPicker",
  props: ModelPicker.props,
  model: Schema.Struct({ open: Schema.NullOr(Open) }),
  message: Message,
  events: ModelPickerEvent,
  queries: {
    current: { query: CurrentModel, args: ($) => ({ session: $.props.session }) },
    models: {
      query: ReadyModels,
      args: () => ({}),
      onChange: (list) =>
        AsyncResult.isSuccess(list) && !list.waiting ? Message.Listed() : undefined,
    },
  },
})
  .make({
    init: () => ({ open: null }),
    update: {
      Toggled: ($) =>
        $.model.open === null
          ? $.set({ open: { query: "", active: null, levels: [], asking: null, moves: 0 } })
              .run(
                HtmlCommand.focus(Search, () => Component.noop, { preventScroll: true }),
                Reread.make(),
              )
              .emit(ModelPickerEvent.Reported({ problem: null }))
          : $.set({ open: null }).run(focusChip()),
      Dismissed: ($, { reason }) =>
        reason === "escape-key" ? $.set({ open: null }).run(focusChip()) : $.set({ open: null }),
      Listed: ($) => {
        const picker = openPicker($);
        if (picker?.active === undefined) return $.model;
        const { open, active } = picker;
        return $.set({ open: { ...open, active: idOf(active), moves: open.moves + 1 } });
      },
      Searched: ($, { query }) => {
        const picker = openPicker($);
        if (picker === undefined) return $.model;
        const { open, models } = picker;
        const [first] = matching(models, query);
        return $.set({
          open: {
            ...open,
            query,
            active: first === undefined ? null : idOf(first),
            asking: null,
            moves: open.moves + 1,
          },
        });
      },
      Moved: ($, { by }) => {
        const picker = openPicker($);
        if (picker?.active === undefined) return $.model;
        const { open, options, active } = picker;
        const next = options.at((options.indexOf(active) + by) % options.length) ?? active;
        return $.set({
          open: { ...open, active: idOf(next), asking: null, moves: open.moves + 1 },
        });
      },
      Leveled: ($, { by }) => {
        const picker = openPicker($);
        if (picker?.active === undefined) return $.model;
        const { open, current, active } = picker;
        const effort = levelAfter(active, levelOf(active, open.levels, current), by);
        if (effort === undefined) return $.model;
        return $.set({
          open: { ...open, levels: [...open.levels, { ...idOf(active), effort }] },
        });
      },
      Pointed: ($, { model }) =>
        $.model.open === null ? $.model : $.set({ open: { ...$.model.open, active: model } }),
      Chosen: ($, { model }) => {
        const picker = openPicker($);
        const chosen = picker?.options.find((each) => model !== null && sameModel(each, model));
        if (picker === undefined || chosen === undefined) return $.model;
        const { open, current } = picker;
        const id = idOf(chosen);
        const effort = levelOf(chosen, open.levels, current);
        if (chosen.efforts.length > 0 && effort === undefined)
          return $.set({ open: { ...open, active: id, asking: id } });
        return $.set({ open: null }).run(
          switchTo($.props.session, { ...id, ...(effort !== undefined && { effort }) }),
          focusChip(),
        );
      },
      Picked: ($, { model }) =>
        $.set({ open: null }).run(switchTo($.props.session, model), focusChip()),
      Switched: ($) => $.emit(ModelPickerEvent.Reported({ problem: null })),
      FailedSwitch: ($, { reason }) =>
        $.emit(ModelPickerEvent.Reported({ problem: `The model could not be changed: ${reason}` })),
    },
    view: (h, model) => {
      const current = Option.getOrNull(AsyncResult.value(h.queries.current));
      if (current === null) return h.div();
      const chipId = h.id("chip");
      const label =
        current.model === null ? "Select model" : modelLabel(current.name, current.model.effort);
      const picker = openPicker({ model, queries: h.queries });
      return h.div.class(styles.root).children(
        h.button
          .ref(Chip)
          .class(styles.chip)
          .attrs({
            id: chipId,
            type: "button",
            "aria-label": current.model === null ? label : `Model: ${label}`,
            "aria-haspopup": "dialog",
            "aria-expanded": `${picker !== undefined}`,
          })
          .on("click", Message.Toggled())
          .children(
            h.span
              .class(styles.label)
              .children(
                current.model === null ? label : current.name,
                current.model?.effort !== undefined && [
                  h.span.class(styles.separator).children(" · "),
                  h.em.class(styles.effort).children(effortLabel(current.model.effort)),
                ],
              ),
            icon(h, "chevron-down"),
          ),
        picker !== undefined && popup(h, chipId, picker, h.queries.models),
      );
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(currentModel, Reread.layer).pipe(Layer.provideMerge(readyModels)),
    ),
  );
