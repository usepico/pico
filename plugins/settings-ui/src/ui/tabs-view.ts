import { type H, Message, type Page } from "./state.ts";
import styles from "./settings.module.css";
import type { Shown } from "./shown.ts";
import type { Model } from "./state.ts";

const other = (page: Page): Page => (page === "settings" ? "plugins" : "settings");

// The two pages' tabs, each marked while its page has changes that are not saved.
export const tabs = (h: H, model: Model, shown: Shown) => {
  const tab = (page: Page, title: string, dot: boolean) =>
    h.button
      .class(styles.tab)
      .attrs({
        type: "button",
        role: "tab",
        id: `${model.id}:tab:${page}`,
        "aria-selected": model.page === page ? "true" : "false",
        "aria-controls": `${model.id}:pane:${page}`,
        tabindex: model.page === page ? "0" : "-1",
        "data-field": `tab:${page}`,
      })
      .on("click", Message.ChoseTab({ page }))
      .on("keydown", (press) =>
        press.key === "ArrowRight" || press.key === "ArrowLeft"
          ? Message.ChoseTab({ page: other(page) })
          : undefined,
      )
      .children(
        title,
        dot && h.span.class(styles.dot).attrs({ role: "img", "aria-label": "Unsaved changes" }),
      );
  return h.div
    .class(styles.tabs)
    .attrs({ role: "tablist", "aria-label": "Pages" })
    .children(
      tab("settings", "Settings", shown.changed.length > 0),
      tab("plugins", "Plugins", shown.changedSwitches.length > 0),
    );
};
