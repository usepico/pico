import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import type { ModelRef } from "@usepico/models/api";
import { effortLabel, type ListedModel, sameModel } from "../ready-models.ts";
import { icon } from "@usepico/ui/client";
import {
  byProvider,
  isNone,
  levelOf,
  None,
  namesakes,
  type Row,
  type Target,
  targetOf,
} from "./choices.ts";
import styles from "./model-picker.module.css";
import { PlaceAndDismiss, ShowActive } from "./mounts.ts";
import { type List, type MenuMessage, type OpenPicker } from "./open-picker.ts";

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

const levelable = (row: Row | undefined) =>
  row !== undefined && !isNone(row) && row.efforts.length > 0;

const hintOf = (asked: ListedModel | undefined, current: ModelRef | null) => {
  if (asked === undefined) return "↑↓ model · ←→ effort · ↵ select";
  return current?.effort === undefined
    ? `Pick an effort for ${asked.name}.`
    : `${asked.name} has no ${effortLabel(current.effort)} effort. Pick one to switch.`;
};

export interface Place {
  readonly anchor: string;
  readonly side: "top" | "bottom";
  readonly label: { readonly "aria-label": string } | { readonly "aria-labelledby": string };
}

type Menu = typeof MenuMessage;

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
  { open, current, models, options, none, active }: OpenPicker,
  list: List,
) => {
  const listId = h.id("list");
  const optionId = (each: Row) => h.id("option", options.indexOf(each));
  const ambiguous = namesakes(models);
  const found = options.filter((each): each is ListedModel => !isNone(each));
  const row = (each: ListedModel) =>
    option(h, say, {
      id: optionId(each),
      key: each.model,
      name: each.name,
      efforts: each.efforts,
      idShown: ambiguous.has(each) ? each.model : undefined,
      target: targetOf(each),
      level: levelOf(each, open.levels, current),
      active: each === active,
      chosen: current !== null && sameModel(each, current),
    });
  const noneRow =
    none !== null &&
    options.includes(None) &&
    option(h, say, {
      id: optionId(None),
      key: "none",
      name: none,
      efforts: [],
      idShown: undefined,
      target: None,
      level: undefined,
      active: active === None,
      chosen: current === null,
    });
  const { asking } = open;
  const asked = asking === null ? undefined : found.find((each) => sameModel(each, asking));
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
        icon(h, "search", styles.icon),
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
              if (key === "Enter") return say.Chosen({ model: active ? targetOf(active) : null });
              if (shift || alt || meta || ctrl || !levelable(active)) return undefined;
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
          noneRow,
          found.length === 0 &&
            (options.length === 0 || models.length === 0) &&
            h.p.class(styles.group).children(emptyText(list, open.query)),
          ...byProvider(found).map(([provider, group]) =>
            h.div
              .key(`provider:${provider}`)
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
    key,
    name,
    efforts,
    idShown,
    target,
    level,
    active,
    chosen,
  }: {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly efforts: ReadonlyArray<string>;
    readonly idShown: string | undefined;
    readonly target: Target;
    readonly level: string | undefined;
    readonly active: boolean;
    readonly chosen: boolean;
  },
) => {
  const title = idShown === undefined ? name : `${name} ${idShown}`;
  const effortText = level === undefined ? "no effort chosen" : `${effortLabel(level)} effort`;
  return h.div
    .key(key)
    .class(styles.option, active && styles.active, chosen && styles.chosen)
    .attrs({
      id,
      role: "option",
      "data-testid": "models-ui/option",
      "aria-label": efforts.length === 0 ? title : `${title}, ${effortText}`,
      "aria-selected": `${chosen}`,
      "data-active": active ? "" : undefined,
    })
    .on("pointermove", () => (active ? undefined : say.Pointed({ model: target })))
    .on("click", say.Chosen({ model: target }))
    .children(
      h.span.class(styles.name).children(name),
      idShown !== undefined && h.span.class(styles.id).children(h.bdi(idShown)),
      active &&
        target !== None &&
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
              .on("click", say.Picked({ model: { ...target, effort } }))
              .children(shortLabels.get(effort) ?? effortLabel(effort)),
          ),
        ),
      !active &&
        chosen &&
        level !== undefined &&
        h.span.class(styles.level).children(effortLabel(level)),
    );
};
