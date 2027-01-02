import type * as View from "effect/ui/View";
import { icon } from "@usepico/ui/client";
import type { Asks, Base, H } from "./state.ts";
import { type Bar, changesOf, mainOf, textOf } from "./model/bar.ts";
import styles from "./settings.module.css";

export const undo = <Msg>(h: H<Msg>, name: string, message: Msg) =>
  h.button
    .class(styles.iconButton)
    .attrs({ type: "button", "aria-label": `Undo ${name}` })
    .on("click", message)
    .children(icon(h, "x", styles.icon));

type Items<Msg> = ReadonlyArray<View.Input<Msg, never>>;

// The bar at the bottom of a page: what it says, and Review with the list `items` of the unsaved changes, Discard
// and the main button.
export const barView = <Msg>(
  h: H<Msg>,
  ask: Asks<Msg>,
  model: Base,
  bar: Bar,
  listed: boolean,
  items: Items<Msg>,
) => {
  const changes = changesOf(bar);
  const main = mainOf(bar);
  const saves = main.action === "save" ? listed : true;
  const open = model.review && changes > 0;
  const say = textOf(bar);
  return h.div
    .class(styles.bar, bar._tag === "Clean" && styles.away)
    .attr("data-bar", bar._tag)
    .children(
      h.ul
        .class(styles.diff)
        .attrs({ id: `${model.id}:bar:changes`, "aria-label": "Unsaved changes" })
        .children(...(open ? items : [])),
      h.div.class(styles.top).children(
        h.div.class(styles.say).attrs({ role: "status", "aria-live": "polite" }).children(say),
        changes > 0 &&
          listed &&
          h.button
            .attrs({
              type: "button",
              "aria-controls": `${model.id}:bar:changes`,
              "aria-expanded": open ? "true" : "false",
              "data-testid": "settings-ui/field",
              "data-field": "bar:review",
            })
            .on("click", ask.ToggledReview())
            .children(open ? "Hide" : "Review"),
        changes > 0 &&
          model.outcome._tag !== "Saving" &&
          h.button
            .class(styles.soft)
            .attr("type", "button")
            .on("click", ask.PressedDiscard())
            .children("Discard"),
        main.action !== "none" &&
          h.button
            .class(styles.go)
            .attrs({
              type: "button",
              "aria-disabled": main.enabled && saves ? "false" : "true",
              "data-testid": "settings-ui/field",
              "data-field": "bar:main",
            })
            .on("click", () =>
              main.enabled && saves
                ? main.action === "save"
                  ? ask.PressedSave()
                  : ask.PressedRestart()
                : undefined,
            )
            .children(main.label),
      ),
    );
};
