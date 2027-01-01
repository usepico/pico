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
import { effortLabel, modelLabel, ReadyModels, readyModels } from "../ready-models.ts";
import { Reread, Switch } from "./commands.ts";
import { CurrentModel, currentModel } from "./current-model.ts";
import { icon } from "@usepico/ui/client";
import styles from "./model-picker.module.css";
import { chosen, freshMenu, leveled, listed, moved, pointed, searched } from "./menu.ts";
import { Message, Open, openPicker } from "./open-picker.ts";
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
          ? $.set({ open: freshMenu })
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
        return picker === undefined ? $.model : $.set({ open: listed(picker) });
      },
      Searched: ($, { query }) => {
        const picker = openPicker($);
        return picker === undefined ? $.model : $.set({ open: searched(picker, query) });
      },
      Moved: ($, { by }) => {
        const picker = openPicker($);
        return picker === undefined ? $.model : $.set({ open: moved(picker, by) });
      },
      Leveled: ($, { by }) => {
        const picker = openPicker($);
        return picker === undefined ? $.model : $.set({ open: leveled(picker, by) });
      },
      Pointed: ($, { model }) =>
        $.model.open === null ? $.model : $.set({ open: pointed($.model.open, model) }),
      Chosen: ($, { model }) => {
        const picker = openPicker($);
        const next = picker === undefined ? undefined : chosen(picker, model);
        if (next === undefined) return $.model;
        if ("open" in next) return $.set({ open: next.open });
        return $.set({ open: null }).run(switchTo($.props.session, next.pick), focusChip());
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
            "data-testid": "models-ui/chip",
            "aria-label": current.model === null ? label : `Model: ${label}`,
            "aria-haspopup": "dialog",
            "aria-expanded": `${picker !== undefined}`,
          })
          .on("click", Message.Toggled())
          .children(
            h.span
              .class(styles.label)
              .attr("data-testid", "models-ui/chip-name")
              .children(
                current.model === null ? label : current.name,
                current.model?.effort !== undefined &&
                  h.em.class(styles.effort).children(effortLabel(current.model.effort)),
              ),
            icon(h, "chevron-down", styles.icon),
          ),
        picker !== undefined &&
          popup(
            h,
            Message,
            { anchor: chipId, side: "top", label: { "aria-label": "Model" } },
            picker,
            h.queries.models,
          ),
      );
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(currentModel, Reread.layer).pipe(Layer.provideMerge(readyModels)),
    ),
  );
