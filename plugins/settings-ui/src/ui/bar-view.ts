import { icon } from "./icons.ts";
import { type H, Message } from "./state.ts";
import { changesOf, mainOf, textOf } from "./model/bar.ts";
import { read } from "./model/draft.ts";
import { showValue } from "./model/rows.ts";
import { isChosenOn, titleOf } from "./model/plugins.ts";
import type { Shown } from "./shown.ts";
import styles from "./settings.module.css";
import type { Model } from "./state.ts";

const undo = (h: H, name: string, message: typeof Message.Type) =>
  h.button
    .class(styles.iconButton)
    .attrs({ type: "button", "aria-label": `Undo ${name}` })
    .on("click", message)
    .children(icon(h, "x"));

const settingChanges = (h: H, model: Model, shown: Shown) =>
  shown.changed.map(({ row, control }) => {
    const draft = model.drafts[row.key];
    const got = draft === undefined ? undefined : read(control, draft);
    const name = `${row.owner}: ${row.title}`;
    return h.li
      .key(row.key)
      .children(
        h.span.children(name),
        h.span.children(
          h.s.children(showValue(control, row.value)),
          " → ",
          got?.ok === true ? showValue(control, got.value) : "not valid yet",
        ),
        undo(h, name, Message.Undone({ key: row.key })),
      );
  });

const pluginChanges = (h: H, model: Model, shown: Shown) => {
  const byPackage = new Map(shown.switches.map((one) => [one.package, one]));
  const changed = shown.changedSwitches.flatMap((pkg) => {
    const one = byPackage.get(pkg);
    return one === undefined ? [] : [one];
  });
  const word = (on: boolean) => (on ? "on" : "off");
  return [
    ...changed.map((one) =>
      h.li
        .key(one.package)
        .children(
          h.span.children(titleOf(one)),
          h.span.children(
            h.s.children(word(one.enabled)),
            " → ",
            word(isChosenOn(one, model.chosen)),
          ),
          undo(h, titleOf(one), Message.UndonePlugin({ package: one.package })),
        ),
    ),
    ...[
      ["Also off", shown.turned.off],
      ["Also on", shown.turned.on],
    ].flatMap(([label, list]) =>
      typeof label === "string" && Array.isArray(list) && list.length > 0
        ? [
            h.li
              .key(label)
              .class(styles.also)
              .children(h.span.children(label), h.span.children(list.map(titleOf).join(", "))),
          ]
        : [],
    ),
  ];
};

export const barView = (h: H, model: Model, shown: Shown) => {
  const { bar } = shown;
  const changes = changesOf(bar);
  const main = mainOf(bar);
  const open = model.review && changes > 0;
  const say = textOf(bar);
  return h.div
    .class(styles.bar, bar._tag === "Clean" && styles.away)
    .attr("data-bar", bar._tag)
    .children(
      h.ul
        .class(styles.diff)
        .attrs({ id: `${model.id}:bar:changes`, "aria-label": "Unsaved changes" })
        .children(
          open
            ? model.page === "settings"
              ? settingChanges(h, model, shown)
              : pluginChanges(h, model, shown)
            : [],
        ),
      h.div.class(styles.top).children(
        h.div.class(styles.say).attrs({ role: "status", "aria-live": "polite" }).children(say),
        changes > 0 &&
          h.button
            .attrs({
              type: "button",
              "aria-controls": `${model.id}:bar:changes`,
              "aria-expanded": open ? "true" : "false",
              "data-field": "bar:review",
            })
            .on("click", Message.ToggledReview())
            .children(open ? "Hide" : "Review"),
        changes > 0 &&
          model.outcome[model.page]._tag !== "Saving" &&
          h.button
            .class(styles.soft)
            .attr("type", "button")
            .on("click", Message.PressedDiscard())
            .children("Discard"),
        main.action !== "none" &&
          h.button
            .class(styles.go)
            .attrs({
              type: "button",
              "aria-disabled": main.enabled ? "false" : "true",
              "data-field": "bar:main",
            })
            .on("click", () =>
              main.enabled
                ? main.action === "save"
                  ? Message.PressedSave()
                  : Message.PressedRestart()
                : undefined,
            )
            .children(main.label),
      ),
    );
};
