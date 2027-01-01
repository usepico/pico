import { Control as ControlFeature } from "../api.ts";
import type { Entry } from "./derive.ts";
import { icon } from "@usepico/ui/client";
import type { Scalar } from "./model/control.ts";
import type { Draft, Problem, ScalarDraft } from "./model/draft.ts";
import { type H as Hook, SettingsMessage as Message } from "./state.ts";
import styles from "./settings.module.css";

type H = Hook<typeof Message.Type>;

export interface Ids {
  readonly control: string;
  readonly label: string;
  readonly hint: string;
  readonly error: string;
}

// The ids of a row's elements, which start with the page's own so that two Settings pages in one document
// share none.
export const idsOf = (scope: string, key: string): Ids => ({
  control: `${scope}:${key}`,
  label: `${scope}:set:${key}:label`,
  hint: `${scope}:set:${key}:hint`,
  error: `${scope}:set:${key}:error`,
});

const Json = JSON;

const emptyText = (draft: ScalarDraft | undefined) =>
  draft?.t === "text" || draft?.t === "json" ? draft.text : "";

// What a supplied control gets as its value: the Json the text holds, null while it is empty or broken.
const valueOfText = (text: string) => {
  try {
    return text.trim() === "" ? null : (Json.parse(text) as never);
  } catch {
    return null;
  }
};

interface Place {
  readonly field: string;
  readonly id: string;
  readonly describedBy: string;
  readonly labelledBy: string;
  readonly invalid: boolean;
  readonly label?: string;
}

const common = (place: Place) => ({
  "data-testid": "settings-ui/field",
  "data-field": place.field,
  "aria-describedby": place.describedBy,
  "aria-invalid": place.invalid ? ("true" as const) : ("false" as const),
  ...(place.label === undefined ? {} : { "aria-label": place.label }),
});

const pickText = (draft: ScalarDraft | undefined) => (draft?.t === "pick" ? (draft.key ?? "") : "");

const json = (
  h: H,
  scalar: Extract<Scalar, { kind: "json" }>,
  draft: ScalarDraft | undefined,
  place: Place,
  edit: (next: ScalarDraft) => typeof Message.Type,
) =>
  h.textarea
    .class(styles.input)
    .attrs({
      ...common(place),
      id: place.id,
      spellcheck: "false",
      autocomplete: "off",
      rows: "4",
      ...(scalar.nullable ? { placeholder: "Empty means none" } : {}),
    })
    .value(emptyText(draft))
    .on("input", ({ value }) => edit({ t: "json", text: value }));

// The control of one value. A scalar is drawn as it is: a switch, a select, a number or text field, or the
// Feature a plugin gives for the type, which falls back to the JSON field.
const scalarView = (
  h: H,
  scalar: Scalar,
  draft: ScalarDraft | undefined,
  place: Place,
  edit: (next: ScalarDraft) => typeof Message.Type,
) => {
  switch (scalar.kind) {
    case "flag":
      return h.input
        .class(styles.switch)
        .attrs({ ...common(place), type: "checkbox", role: "switch", id: place.id })
        .checked(draft?.t === "flag" && draft.on)
        .on("change", ({ checked }) => edit({ t: "flag", on: checked }));
    case "pick":
      return h.select
        .class(styles.input)
        .attrs({ ...common(place), id: place.id })
        .value(pickText(draft))
        .on("change", ({ value }) => edit({ t: "pick", key: value === "" ? null : value }))
        .children(
          scalar.nullable && h.option.attr("value", "").children("None"),
          scalar.options.map(({ key, label }) =>
            h.option.key(key).attr("value", key).children(label),
          ),
        );
    case "text":
      return h.input
        .class(styles.input)
        .attrs({
          ...common(place),
          id: place.id,
          type: "text",
          spellcheck: "false",
          autocomplete: "off",
          autocapitalize: "off",
        })
        .value(emptyText(draft))
        .on("input", ({ value }) => edit({ t: "text", text: value }));
    case "number":
      return h.input
        .class(styles.input, styles.number)
        .attrs({
          ...common(place),
          id: place.id,
          type: "text",
          inputmode: scalar.integer ? "numeric" : "decimal",
          autocomplete: "off",
        })
        .value(emptyText(draft))
        .on("input", ({ value }) => edit({ t: "text", text: value }));
    case "json": {
      const field = json(h, scalar, draft, place, edit);
      if (scalar.feature === null) return field;
      const text = emptyText(draft);
      return h.div
        .attrs({
          "data-testid": "settings-ui/field",
          "data-field": place.field,
          role: "group",
          "aria-labelledby": place.labelledBy,
        })
        .children(
          ControlFeature(scalar.feature).render(h, {
            key: place.field,
            props: {
              value: valueOfText(text),
              nullable: scalar.nullable,
              schema: scalar.schema,
              disabled: false,
              invalid: place.invalid,
              labelledBy: place.labelledBy,
              describedBy: place.describedBy,
            },
            onEmit: {
              Changed: ({ value }) =>
                edit({
                  t: "json",
                  text: value === null && scalar.nullable ? "" : Json.stringify(value, null, 2),
                }),
            },
            fallback: () => field,
          }),
        );
    }
  }
};

const removeButton = (h: H, key: string, id: number, what: string) =>
  h.button
    .class(styles.iconButton)
    .attrs({ type: "button", "aria-label": `Remove ${what}` })
    .on("click", Message.Removed({ key, id }))
    .children(icon(h, "x", styles.icon));

const hasProblem = (
  problems: ReadonlyArray<Problem>,
  item: number | null,
  field: Problem["field"],
) => problems.some((problem) => problem.item === item && problem.field === field);

// What a row draws beside its name (side), and below it (below), and whether the control wants the width.
export const controlView = (
  h: H,
  { row, control }: Entry,
  draft: Draft,
  problems: ReadonlyArray<Problem>,
  ids: Ids,
) => {
  const { key } = row;
  const describedBy = `${ids.hint} ${ids.error}`;
  const whole = (next: Draft) => Message.Edited({ key, item: null, draft: next });
  if (control.kind === "list" || control.kind === "dict") {
    const rows =
      draft.t === "list"
        ? draft.items.map((each, at) => {
            const edit = (next: ScalarDraft) => Message.Edited({ key, item: each.id, draft: next });
            const place: Place = {
              field: `${key}#${each.id}`,
              id: `${ids.control}#${each.id}`,
              describedBy,
              labelledBy: ids.label,
              invalid: hasProblem(problems, each.id, "value"),
              label: `Item ${at + 1}`,
            };
            return h.div
              .key(String(each.id))
              .class(styles.item)
              .children(
                scalarView(h, control.item, each.draft, place, edit),
                removeButton(h, key, each.id, `item ${at + 1}`),
              );
          })
        : draft.t === "dict"
          ? draft.items.map((each, at) => {
              const edit = (next: ScalarDraft) =>
                Message.Edited({ key, item: each.id, draft: next });
              const place: Place = {
                field: `${key}#${each.id}`,
                id: `${ids.control}#${each.id}`,
                describedBy,
                labelledBy: ids.label,
                invalid: hasProblem(problems, each.id, "value"),
                label: `Value of entry ${at + 1}`,
              };
              return h.div
                .key(String(each.id))
                .class(styles.pair)
                .children(
                  h.input
                    .class(styles.input)
                    .attrs({
                      type: "text",
                      spellcheck: "false",
                      autocomplete: "off",
                      autocapitalize: "off",
                      placeholder: "Name",
                      "aria-label": `Name of entry ${at + 1}`,
                      "data-field": `${key}#${each.id}:name`,
                      "aria-describedby": describedBy,
                      "aria-invalid": hasProblem(problems, each.id, "name") ? "true" : "false",
                    })
                    .value(each.name)
                    .on("input", ({ value }) => Message.Renamed({ key, id: each.id, name: value })),
                  scalarView(h, control.item, each.draft, place, edit),
                  removeButton(h, key, each.id, `entry ${at + 1}`),
                );
            })
          : [];
    return {
      side: null,
      wide: false,
      below: h.div
        .class(styles.pairs)
        .attrs({ "data-field": key, role: "group", "aria-labelledby": ids.label })
        .children(
          rows,
          h.button
            .class(styles.text)
            .attrs({
              type: "button",
              "data-testid": "settings-ui/field",
              "data-field": `${key}#add`,
            })
            .on("click", Message.Added({ key }))
            .children(control.kind === "dict" ? "Add an entry" : "Add an item"),
        ),
    };
  }
  const place: Place = {
    field: key,
    id: ids.control,
    describedBy,
    labelledBy: ids.label,
    invalid: hasProblem(problems, null, "value"),
  };
  const view = scalarView(h, control, draft as ScalarDraft, place, whole);
  const wide = control.kind === "text" || control.kind === "pick" || control.kind === "json";
  return wide ? { side: null, below: view, wide } : { side: view, below: null, wide };
};
