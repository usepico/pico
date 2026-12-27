import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import type { ModelRef } from "@usepico/models/api";
import { effortLabel, type ListedModel, sameModel } from "../ready-models.ts";
import { icon } from "./icons.ts";
import { byProvider, levelOf, namesakes } from "./choices.ts";
import styles from "./model-picker.module.css";
import { PlaceAndDismiss, ShowActive } from "./mounts.ts";
import { idOf, type List, Message, type OpenPicker } from "./open-picker.ts";

export const Search = Html.ref("Search", "input");

const shortLabels: ReadonlyMap<string, string> = new Map([
  ["minimal", "Min"],
  ["medium", "Med"],
  ["xhigh", "XHi"],
]);

const emptyText = (list: List, query: string) => {
  if (Option.exists(AsyncResult.value(list), (models) => models.length > 0 && query !== ""))
    return "No matching models";
  return AsyncResult.matchWithError(list, {
    onInitial: () => "Loading models…",
    onError: (failed) =>
      failed._tag === "Offline"
        ? "Models available when connected to pico"
        : `The models could not be loaded: ${failed.message}`,
    onDefect: (defect) => `The models could not be loaded: ${String(defect)}`,
    onSuccess: () => "No models available",
  });
};

const hintOf = (asked: ListedModel | undefined, current: ModelRef | null) => {
  if (asked === undefined) return "↑↓ model · ←→ effort · ↵ select";
  return current?.effort === undefined
    ? `Pick an effort for ${asked.name}.`
    : `${asked.name} has no ${effortLabel(current.effort)} effort. Pick one to switch.`;
};

export const popup = (
  h: Html.H<typeof Message.Type>,
  chip: string,
  { open, current, models, options, active }: OpenPicker,
  list: List,
) => {
  const listId = h.id("list");
  const optionId = (each: ListedModel) => h.id("option", options.indexOf(each));
  const ambiguous = namesakes(models);
  const { asking } = open;
  const asked = asking === null ? undefined : options.find((each) => sameModel(each, asking));
  return h.div
    .key("popup")
    .class(styles.popup)
    .popover("manual", true)
    .attrs({ role: "dialog", "aria-label": "Model" })
    .onMount(
      PlaceAndDismiss({ chip }).pipe(Mount.map(({ reason }) => Message.Dismissed({ reason }))),
    )
    .children(
      h.div.class(styles.find).children(
        icon(h, "search"),
        h.input
          .ref(Search)
          .class(styles.search)
          .attrs({
            role: "combobox",
            "aria-label": "Search models",
            "aria-expanded": "true",
            "aria-controls": listId,
            "aria-activedescendant": active && optionId(active),
            placeholder: "Search models",
            autocomplete: "off",
            spellcheck: "false",
          })
          .value(open.query)
          .on("input", ({ value }) => Message.Searched({ query: value }))
          .on(
            "keydown",
            ({ key, composing, shift, alt, meta, ctrl }) => {
              if (composing) return undefined;
              if (key === "ArrowDown") return Message.Moved({ by: 1 });
              if (key === "ArrowUp") return Message.Moved({ by: -1 });
              // An Enter left to the browser would submit the form around the picker.
              if (key === "Enter") return Message.Chosen({ model: active ? idOf(active) : null });
              if (shift || alt || meta || ctrl || !active?.efforts.length) return undefined;
              if (key === "ArrowRight") return Message.Leveled({ by: 1 });
              if (key === "ArrowLeft") return Message.Leveled({ by: -1 });
              return undefined;
            },
            { preventDefault: true },
          ),
      ),
      h.div
        .class(styles.list)
        .attrs({ id: listId, role: "listbox", "aria-label": "Models" })
        .onMount(ShowActive({ moves: open.moves }))
        // A press on a row would take the focus from the search field.
        .on("mousedown", () => undefined, { preventDefault: "always" })
        .children(
          options.length === 0 && h.p.class(styles.group).children(emptyText(list, open.query)),
          ...byProvider(options).map(([provider, group]) =>
            h.div
              .key(provider)
              .attrs({ role: "group", "aria-label": provider })
              .children(
                h.p.class(styles.group).children(provider),
                ...group.map((each) =>
                  option(h, {
                    id: optionId(each),
                    listed: each,
                    ambiguous: ambiguous.has(each),
                    level: levelOf(each, open.levels, current),
                    active: each === active,
                    chosen: current !== null && sameModel(each, current),
                  }),
                ),
              ),
          ),
        ),
      h.p
        .class(styles.hint, asked !== undefined && styles.asking)
        .attr("role", "status")
        .children(hintOf(asked, current)),
    );
};

const option = (
  h: Html.H<typeof Message.Type>,
  {
    id,
    listed,
    ambiguous,
    level,
    active,
    chosen,
  }: {
    readonly id: string;
    readonly listed: ListedModel;
    readonly ambiguous: boolean;
    readonly level: string | undefined;
    readonly active: boolean;
    readonly chosen: boolean;
  },
) => {
  const { name, model, efforts } = listed;
  const title = ambiguous ? `${name} ${model}` : name;
  const effortText = level === undefined ? "no effort chosen" : `${effortLabel(level)} effort`;
  return h.div
    .key(model)
    .class(styles.option, active && styles.active, chosen && styles.chosen)
    .attrs({
      id,
      role: "option",
      "aria-label": efforts.length === 0 ? title : `${title}, ${effortText}`,
      "aria-selected": `${chosen}`,
      "data-active": active ? "" : undefined,
    })
    .on("pointermove", () => (active ? undefined : Message.Pointed({ model: idOf(listed) })))
    .on("click", Message.Chosen({ model: idOf(listed) }))
    .children(
      h.span.class(styles.name).children(name),
      ambiguous && h.span.class(styles.id).children(h.bdi(model)),
      active &&
        efforts.length > 0 &&
        h.span.class(styles.efforts).children(
          ...efforts.map((effort) =>
            h.button
              .key(effort)
              .attrs({
                type: "button",
                tabindex: "-1",
                title: effortLabel(effort),
                "aria-label": `Effort ${effortLabel(effort)}`,
                "aria-pressed": `${effort === level}`,
              })
              .on("click", Message.Picked({ model: { ...idOf(listed), effort } }))
              .children(shortLabels.get(effort) ?? effortLabel(effort)),
          ),
        ),
      !active &&
        chosen &&
        level !== undefined &&
        h.span.class(styles.level).children(effortLabel(level)),
    );
};
