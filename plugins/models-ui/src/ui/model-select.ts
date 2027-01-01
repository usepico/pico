import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { ControlEvent } from "@usepico/settings-ui/api";
import { ModelRef } from "@usepico/models/api";
import { ModelSelect } from "../api.ts";
import { effortLabel, ReadyModels, readyModels, sameModel } from "../ready-models.ts";
import { Reread } from "./commands.ts";
import { icon } from "@usepico/ui/client";
import { None } from "./choices.ts";
import { chosen, freshMenu, leveled, listed, moved, pointed, searched } from "./menu.ts";
import styles from "./model-picker.module.css";
import { type List, MenuMessage, Open, pickerOf } from "./open-picker.ts";
import { popup, Search } from "./popup.ts";

const Field = Html.ref("Field", "button");

const noneName = "None";

const decode = Schema.decodeUnknownOption(ModelRef);

const focusField = () => HtmlCommand.focus(Field, () => Component.noop, { preventScroll: true });

export const ModelSelectView = Html.component({
  name: "ModelSelect",
  props: ModelSelect.props,
  model: Schema.Struct({ open: Schema.NullOr(Open) }),
  message: MenuMessage,
  events: ControlEvent,
  queries: {
    models: {
      query: ReadyModels,
      args: () => ({}),
      onChange: (list) =>
        AsyncResult.isSuccess(list) && !list.waiting ? MenuMessage.Listed() : undefined,
    },
  },
})
  .make({
    init: () => ({ open: null }),
    update: {
      Toggled: ($) =>
        $.model.open === null
          ? $.set({ open: freshMenu }).run(
              HtmlCommand.focus(Search, () => Component.noop, { preventScroll: true }),
              Reread.make(),
            )
          : $.set({ open: null }).run(focusField()),
      Dismissed: ($, { reason }) =>
        reason === "escape-key" ? $.set({ open: null }).run(focusField()) : $.set({ open: null }),
      Listed: ($) => {
        const picker = openOf($);
        return picker === undefined ? $.model : $.set({ open: listed(picker) });
      },
      Searched: ($, { query }) => {
        const picker = openOf($);
        return picker === undefined ? $.model : $.set({ open: searched(picker, query) });
      },
      Moved: ($, { by }) => {
        const picker = openOf($);
        return picker === undefined ? $.model : $.set({ open: moved(picker, by) });
      },
      Leveled: ($, { by }) => {
        const picker = openOf($);
        return picker === undefined ? $.model : $.set({ open: leveled(picker, by) });
      },
      Pointed: ($, { model }) =>
        $.model.open === null ? $.model : $.set({ open: pointed($.model.open, model) }),
      Chosen: ($, { model }) => {
        const picker = openOf($);
        if (picker === undefined) return $.model;
        if (model === None && picker.none !== null)
          return $.set({ open: null })
            .run(focusField())
            .emit(ControlEvent.Changed({ value: null }));
        const next = chosen(picker, model);
        if (next === undefined) return $.model;
        return "open" in next
          ? $.set({ open: next.open })
          : $.set({ open: null })
              .run(focusField())
              .emit(ControlEvent.Changed({ value: next.pick }));
      },
      Picked: ($, { model }) =>
        $.set({ open: null })
          .run(focusField())
          .emit(ControlEvent.Changed({ value: model })),
    },
    view: (h, model) => {
      const current = Option.getOrNull(decode(h.props.value));
      const open = openOf({ model, props: h.props, queries: h.queries });
      const fieldId = h.id("field");
      const listed = Option.getOrElse(AsyncResult.value(h.queries.models), () => []);
      const name =
        current === null
          ? h.props.nullable
            ? noneName
            : "Select model"
          : (listed.find((each) => sameModel(each, current))?.name ?? current.model);
      return h.div.class(styles.select).children(
        h.button
          .ref(Field)
          .class(styles.field)
          .attrs({
            id: fieldId,
            type: "button",
            "data-testid": "models-ui/select",
            disabled: h.props.disabled ? "" : undefined,
            "aria-labelledby": `${h.props.labelledBy} ${fieldId}`,
            "aria-describedby": h.props.describedBy,
            "aria-invalid": h.props.invalid ? "true" : "false",
            "aria-haspopup": "dialog",
            "aria-expanded": `${open !== undefined}`,
          })
          .on("click", MenuMessage.Toggled())
          .children(
            h.span
              .class(styles.label)
              .children(
                name,
                current?.effort !== undefined &&
                  h.em.class(styles.effort).children(effortLabel(current.effort)),
              ),
            icon(h, "chevron-down", styles.icon),
          ),
        open !== undefined &&
          popup(
            h,
            MenuMessage,
            { anchor: fieldId, side: "bottom", label: { "aria-labelledby": h.props.labelledBy } },
            open,
            h.queries.models,
          ),
      );
    },
  })
  .pipe(Component.provide(Reread.layer.pipe(Layer.provideMerge(readyModels))));

const openOf = ($: {
  readonly model: { readonly open: Open | null };
  readonly props: typeof ModelSelect.props.Type;
  readonly queries: { readonly models: List };
}) => {
  const { open } = $.model;
  const current = Option.getOrNull(decode($.props.value));
  return open === null
    ? undefined
    : {
        open,
        current,
        ...pickerOf(open, current, $.queries.models, $.props.nullable ? noneName : null),
      };
};
