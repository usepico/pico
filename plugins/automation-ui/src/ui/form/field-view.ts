import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as Mount from "effect/ui/Mount";
import styles from "../automation.module.css";
import type { Draft, Field } from "./fields.ts";
import { type H, Message } from "./message.ts";

const TextRef = Html.ref("Text", "input");
const AreaRef = Html.ref("Area", "textarea");
const CheckRef = Html.ref("Check", "input");
export const OptionRef = Html.ref("Option", "button");

// The option of a group that a Tab reaches: the chosen one, else the first.
const reachOf = (field: Field, draft: Draft | undefined) =>
  (field.options.find(({ key }) => key === draft) ?? field.options[0])?.key;

export const focusOf = (field: Field, draft: Draft | undefined) => {
  const none = () => Component.noop;
  switch (field.kind) {
    case "json":
      return HtmlCommand.focus(AreaRef.at(field.name), none);
    case "boolean":
      return HtmlCommand.focus(CheckRef.at(field.name), none);
    case "enum":
      return HtmlCommand.focus(OptionRef.at(`${field.name}/${reachOf(field, draft)}`), none);
    default:
      return HtmlCommand.focus(TextRef.at(field.name), none);
  }
};

const TakeFocus = Mount.make(
  "pico/automation-ui/FormTakeFocus",
  {},
  (field: { readonly focus: () => void }) =>
    Effect.sync(() => field.focus()).pipe(Effect.as(Component.noop)),
);

const textOf = (draft: Draft | undefined) => (typeof draft === "string" ? draft : "");

export const fieldView = (
  h: H,
  automation: string,
  field: Field,
  draft: Draft | undefined,
  problem: string | undefined,
  first: boolean,
) => {
  const { name, kind, required, description } = field;
  const id = `${automation}/${name}`;
  const hint = [description, !required && "optional"].filter(Boolean).join(", ");
  const edited = (value: string | boolean | null) => Message.Edited({ name, draft: value });
  const describedBy = {
    id,
    "aria-describedby": hint === "" ? `${id}#problem` : `${id}#hint ${id}#problem`,
    "aria-invalid": problem === undefined ? ("false" as const) : ("true" as const),
  };
  const control = (() => {
    switch (kind) {
      case "boolean":
        return h.input
          .ref(CheckRef.at(name))
          .attrs({ ...describedBy, type: "checkbox" })
          .checked(draft === true)
          .on("change", ({ checked }) => edited(checked));
      case "enum": {
        const options = field.options;
        const reach = reachOf(field, draft);
        const chosen = options.find(({ key }) => key === draft)?.key ?? null;
        return h.div
          .class(styles.pick)
          .attrs({
            id,
            role: "radiogroup",
            "aria-labelledby": `${id}#label`,
            "aria-describedby": describedBy["aria-describedby"],
            "aria-invalid": describedBy["aria-invalid"],
          })
          .children(
            options.map(({ key: option, label }, nth) => {
              const radio = h.button
                .key(option)
                .ref(OptionRef.at(`${name}/${option}`))
                .attrs({
                  type: "button",
                  role: "radio",
                  "aria-checked": option === chosen ? "true" : "false",
                  tabindex: option === reach ? "0" : "-1",
                })
                .on("click", option === chosen && !required ? edited(null) : edited(option))
                .on(
                  "keydown",
                  (press) => {
                    const to = {
                      ArrowRight: options[nth + 1] ?? options[0],
                      ArrowDown: options[nth + 1] ?? options[0],
                      ArrowLeft: options[nth - 1] ?? options.at(-1),
                      ArrowUp: options[nth - 1] ?? options.at(-1),
                      Home: options[0],
                      End: options.at(-1),
                    }[press.key]?.key;
                    return to === undefined ? undefined : Message.Moved({ name, option: to });
                  },
                  { preventDefault: true },
                )
                .children(label);
              return first && option === reach ? radio.onMount(TakeFocus()) : radio;
            }),
          );
      }
      case "json":
        return h.textarea
          .ref(AreaRef.at(name))
          .attrs({ ...describedBy, spellcheck: "false", autocomplete: "off", rows: "4" })
          .value(textOf(draft))
          .on("input", ({ value }) => edited(value));
      default:
        return h.input
          .ref(TextRef.at(name))
          .attrs({
            ...describedBy,
            type: "text",
            spellcheck: "false",
            autocomplete: "off",
            ...(kind === "integer" ? { inputmode: "numeric" } : {}),
          })
          .value(textOf(draft))
          .on("input", ({ value }) => edited(value));
    }
  })();
  return h.div
    .key(name)
    .class(styles.field)
    .children(
      h.div.class(styles.head).children(
        kind === "enum"
          ? h.span.attr("id", `${id}#label`).class(styles.label).children(name)
          : h.label
              .attr("for", id)
              .class(styles.label, kind === "boolean" && styles.check)
              .children(kind === "boolean" && control, name),
        hint !== "" && h.small.attr("id", `${id}#hint`).children(hint),
      ),
      kind !== "boolean" && (first && kind !== "enum" ? control.onMount(TakeFocus()) : control),
      h.span
        .class(styles.problem)
        .attrs({ id: `${id}#problem`, role: "alert" })
        .children(problem ?? ""),
    );
};
