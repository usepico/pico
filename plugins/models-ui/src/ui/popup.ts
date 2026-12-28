import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import type { ModelRef } from "@usepico/models/api";
import { effortLabel, type ListedModel, sameModel } from "../ready-models.ts";
import { icon } from "./icons.ts";
import { byProvider, isNone, levelOf, namesakes } from "./choices.ts";
import styles from "./model-picker.module.css";
import { PlaceAndDismiss, ShowActive } from "./mounts.ts";
import { idOf, type List, type MenuMessage, type OpenPicker } from "./open-picker.ts";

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

// Where the menu stands against its anchor, and what names its dialog.
export interface Place {
  readonly anchor: string;
  readonly side: "top" | "bottom";
  readonly label: { readonly "aria-label": string } | { readonly "aria-labelledby": string };
}

type Menu = typeof MenuMessage;

// The messages a menu sends, made by the enum of the component that draws it, which has these among its own.
export interface Says<Msg> {
  readonly Dismissed: (...given: Parameters<Menu["Dismissed"]>) => Msg;
  readonly Searched: (...given: Parameters<Menu["Searched"]>) => Msg;
  readonly Moved: (...given: Parameters<Menu["Moved"]>) => Msg;
  readonly Leveled: (...given: Parameters<Menu["Leveled"]>) => Msg;
  readonly Pointed: (...given: Parameters<Menu["Pointed"]>) => Msg;
  readonly Chosen: (...given: Parameters<Menu["Chosen"]>) => Msg;
  readonly Picked: (...given: Parameters<Menu["Picked"]>) => Msg;
}

export const popup = <Msg>(
  h: Html.H<Msg>,
  say: Says<Msg>,
  place: Place,
  { open, current, models, options, active }: OpenPicker,
  list: List,
) => {
  const listId = h.id("list");
  const optionId = (each: ListedModel) => h.id("option", options.indexOf(each));
  const ambiguous = namesakes(models);
  const found = options.filter((each) => !isNone(each));
  const row = (each: ListedModel) =>
    option(h, say, {
      id: optionId(each),
      listed: each,
      ambiguous: ambiguous.has(each),
      level: levelOf(each, open.levels, current),
      active: each === active,
      chosen: current === null ? isNone(each) : sameModel(each, current),
    });
  const { asking } = open;
  const asked = asking === null ? undefined : options.find((each) => sameModel(each, asking));
  return h.div
    .key("popup")
    .class(styles.popup)
    .popover("manual", true)
    .attrs({ role: "dialog", ...place.label })
    .onMount(
      PlaceAndDismiss({ anchor: place.anchor, side: place.side }).pipe(
        Mount.map(({ reason }) => say.Dismissed({ reason })),
      ),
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
          .on("input", ({ value }) => say.Searched({ query: value }))
          .on(
            "keydown",
            ({ key, composing, shift, alt, meta, ctrl }) => {
              if (composing) return undefined;
              if (key === "ArrowDown") return say.Moved({ by: 1 });
              if (key === "ArrowUp") return say.Moved({ by: -1 });
              // An Enter left to the browser would submit the form around the picker.
              if (key === "Enter") return say.Chosen({ model: active ? idOf(active) : null });
              if (shift || alt || meta || ctrl || !active?.efforts.length) return undefined;
              if (key === "ArrowRight") return say.Leveled({ by: 1 });
              if (key === "ArrowLeft") return say.Leveled({ by: -1 });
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
          ...options.filter((each) => isNone(each)).map(row),
          found.length === 0 &&
            (options.length === 0 || open.query === "") &&
            h.p.class(styles.group).children(emptyText(list, open.query)),
          ...byProvider(found).map(([provider, group]) =>
            h.div
              .key(provider)
              .attrs({ role: "group", "aria-label": provider })
              .children(h.p.class(styles.group).children(provider), ...group.map(row)),
          ),
        ),
      h.p
        .class(styles.hint, asked !== undefined && styles.asking)
        .attr("role", "status")
        .children(hintOf(asked, current)),
    );
};

const option = <Msg>(
  h: Html.H<Msg>,
  say: Says<Msg>,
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
    .on("pointermove", () => (active ? undefined : say.Pointed({ model: idOf(listed) })))
    .on("click", say.Chosen({ model: idOf(listed) }))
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
              .on("click", say.Picked({ model: { ...idOf(listed), effort } }))
              .children(shortLabels.get(effort) ?? effortLabel(effort)),
          ),
        ),
      !active &&
        chosen &&
        level !== undefined &&
        h.span.class(styles.level).children(effortLabel(level)),
    );
};
