import styles from "../view.module.css";

export const selects = (node: HTMLElement) => {
  const selection = getSelection();
  return (
    selection !== null && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(node)
  );
};

// The parts of a page's text after these sleep: the window does not lay them out. It stands still for more than a
// second when it lays out a page of 79,000 spans, which it also does when the tab comes to the front.
const awake = 4;

export const partOf = (layers: HTMLElement) => {
  const part = document.createElement("div");
  const before = layers.getElementsByClassName(styles.text ?? "").length;
  part.className = `${styles.text ?? ""} ${before < awake ? "" : (styles.asleep ?? "")}`;
  return part;
};

// A part wakes while the pointer is on it or a selection reaches into it.
export const wakesText = (node: HTMLElement, signal: AbortSignal) => {
  const sleepers = () => node.querySelectorAll<HTMLElement>(`.${styles.asleep ?? ""}`);
  node.addEventListener(
    "pointerover",
    ({ target }) => {
      if (!(target instanceof HTMLElement) || !target.matches(`.${styles.asleep ?? ""}`)) return;
      for (const part of sleepers()) part.classList.toggle(styles.under ?? "", part === target);
    },
    { signal },
  );
  document.addEventListener(
    "selectionchange",
    () => {
      for (const part of sleepers()) part.classList.toggle(styles.selected ?? "", selects(part));
    },
    { signal },
  );
};
