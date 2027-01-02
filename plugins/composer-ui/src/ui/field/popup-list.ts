import type { EditorView } from "prosemirror-view";
import type { Row } from "../../key.ts";
import styles from "./popup.module.css";

export type Display =
  | { readonly _tag: "Hidden" }
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Stale"; readonly rows: ReadonlyArray<Row> }
  | { readonly _tag: "Live"; readonly rows: ReadonlyArray<Row>; readonly active: number };

const c = (name: string) => styles[name] ?? "";

const loadingText = "Loading\u2026";

let lists = 0;

// The id of each option follows its row, so that a screen reader hears of the active row changing only when it does,
// and not when rows come in before it.
const optionIds = (list: string, rows: ReadonlyArray<Row>) => {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = `${list}-${encodeURIComponent(row.id)}`;
    const times = seen.get(base) ?? 0;
    seen.set(base, times + 1);
    return times === 0 ? base : `${base}~${times}`;
  });
};

export const isChoice = (row: Row) => row.text !== undefined;

// The listbox that a popup draws in the document of its field, and the attributes the field has while it shows
// rows that can be chosen.
export const makeList = (view: EditorView, pick: (row: Row) => void) => {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const id = `pico-popup-${++lists}`;
  const list = doc.createElement("div");
  list.id = id;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Suggestions");
  list.className = c("list");
  list.hidden = true;
  doc.body.append(list);
  // A listbox holds options and groups only, so the lines that say the list is loading or a group failed are
  // aria-hidden there and a status beside it says them.
  const status = doc.createElement("div");
  status.setAttribute("role", "status");
  status.className = c("status");
  doc.body.append(status);

  let shown = false;

  const place = () => {
    if (!shown) return;
    const vv = win?.visualViewport;
    const area = {
      top: vv?.offsetTop ?? 0,
      left: vv?.offsetLeft ?? 0,
      width: vv?.width ?? win?.innerWidth ?? 800,
      height: vv?.height ?? win?.innerHeight ?? 600,
    };
    const edge = 8;
    const gap = 4;
    const caret = view.coordsAtPos(view.state.selection.head);
    const wide = Math.min(340, area.width - 2 * edge);
    const above = caret.top - area.top - edge - gap;
    const below = area.top + area.height - caret.bottom - edge - gap;
    const up = above >= 160 || above >= below;
    list.style.width = `${wide}px`;
    list.style.left = `${Math.max(area.left + edge, Math.min(caret.left, area.left + area.width - wide - edge))}px`;
    list.style.maxHeight = `${Math.max(48, Math.min(280, up ? above : below))}px`;
    const height = list.offsetHeight;
    const top = up ? caret.top - gap - height : caret.bottom + gap;
    list.style.top = `${Math.max(area.top + edge, Math.min(top, area.top + area.height - edge - height))}px`;
  };

  const attributes = (display: Display) => {
    const dom = view.dom;
    if (display._tag !== "Live") {
      for (const name of [
        "aria-expanded",
        "aria-controls",
        "aria-activedescendant",
        "aria-autocomplete",
        "aria-haspopup",
      ])
        dom.removeAttribute(name);
      return;
    }
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-haspopup", "listbox");
    dom.setAttribute("aria-expanded", "true");
    dom.setAttribute("aria-controls", id);
    const active = optionIds(id, display.rows)[display.active];
    if (active !== undefined) dom.setAttribute("aria-activedescendant", active);
    else dom.removeAttribute("aria-activedescendant");
  };

  const lineOf = (text: string) => {
    const line = doc.createElement("p");
    line.className = c("line");
    line.setAttribute("aria-hidden", "true");
    line.textContent = text;
    return line;
  };

  const optionOf = (row: Row, at: number, optionId: string, display: Display) => {
    const option = doc.createElement("div");
    option.className = c("option");
    const label = doc.createElement("span");
    label.className = c("label");
    label.setAttribute("dir", "auto");
    let cut = 0;
    for (const [from, to] of row.marks ?? []) {
      label.append(row.label.slice(cut, from));
      const mark = doc.createElement("mark");
      mark.textContent = row.label.slice(from, to);
      label.append(mark);
      cut = to;
    }
    label.append(row.label.slice(cut));
    option.append(label);
    if (row.detail !== undefined) {
      const detail = doc.createElement("span");
      detail.className = c("detail");
      detail.setAttribute("dir", "auto");
      detail.textContent = row.detail;
      option.append(detail);
    }
    if (display._tag !== "Live") return option;
    option.id = optionId;
    option.setAttribute("role", "option");
    option.setAttribute("data-testid", "composer-ui/option");
    option.setAttribute("aria-selected", String(at === display.active));
    option.addEventListener("mousedown", (event: { readonly preventDefault: () => void }) =>
      event.preventDefault(),
    );
    option.addEventListener("click", () => pick(row));
    return option;
  };

  const rowsOf = (display: Display & { readonly rows: ReadonlyArray<Row> }) => {
    const parts: Array<Node> = [];
    let group: string | undefined;
    let box = list;
    const ids = optionIds(id, display.rows);
    display.rows.forEach((row, at) => {
      if (row.group !== group) {
        group = row.group;
        if (group === undefined) box = list;
        else {
          const heading = doc.createElement("div");
          heading.className = c("heading");
          heading.setAttribute("aria-hidden", "true");
          heading.textContent = group;
          const section = doc.createElement("div");
          section.setAttribute("role", "group");
          section.setAttribute("data-testid", "composer-ui/option-group");
          section.setAttribute("aria-label", group);
          section.append(heading);
          parts.push(section);
          box = section;
        }
      }
      const item = isChoice(row) ? optionOf(row, at, ids[at] ?? "", display) : lineOf(row.label);
      if (box === list) parts.push(item);
      else box.append(item);
    });
    return parts;
  };

  const show = (display: Display) => {
    shown = display._tag !== "Hidden";
    list.hidden = !shown;
    attributes(display);
    if (display._tag === "Stale") list.setAttribute("aria-hidden", "true");
    else list.removeAttribute("aria-hidden");
    status.textContent =
      display._tag === "Loading"
        ? loadingText
        : display._tag === "Live"
          ? display.rows
              .filter((row) => !isChoice(row))
              .map((row) => row.label)
              .join(". ")
          : "";
    list.replaceChildren(
      ...(display._tag === "Hidden"
        ? []
        : display._tag === "Loading"
          ? [lineOf(loadingText)]
          : rowsOf(display)),
    );
    place();
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };

  const placeAgain = () => place();
  win?.addEventListener("resize", placeAgain);
  win?.addEventListener("scroll", placeAgain, true);
  win?.visualViewport?.addEventListener("resize", placeAgain);
  win?.visualViewport?.addEventListener("scroll", placeAgain);

  const destroy = () => {
    win?.removeEventListener("resize", placeAgain);
    win?.removeEventListener("scroll", placeAgain, true);
    win?.visualViewport?.removeEventListener("resize", placeAgain);
    win?.visualViewport?.removeEventListener("scroll", placeAgain);
    list.remove();
    status.remove();
  };

  return { show, destroy };
};
