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

export const partOf = (layers: HTMLElement, words: string) => {
  const part = document.createElement("div");
  part.className = styles.text ?? "";
  if (layers.getElementsByClassName(part.className).length < awake) return part;
  part.classList.add(styles.asleep ?? "");
  // A screen reader finds nothing in a part that sleeps.
  part.role = "img";
  part.ariaLabel = words;
  return part;
};

// A part wakes while the pointer is on it or a selection reaches into it. It is no picture then, since Safari on a phone
// finds no word in a picture.
export const wakesText = (node: HTMLElement, signal: AbortSignal) => {
  const sleepers = () => node.querySelectorAll<HTMLElement>(`.${styles.asleep ?? ""}`);
  const wakes = (part: HTMLElement, by: string | undefined, now: boolean) => {
    part.classList.toggle(by ?? "", now);
    part.role = part.matches(`.${styles.under ?? ""}, .${styles.selected ?? ""}`) ? null : "img";
  };
  node.addEventListener(
    "pointerover",
    ({ target }) => {
      if (!(target instanceof HTMLElement) || !target.matches(`.${styles.asleep ?? ""}`)) return;
      for (const part of sleepers()) wakes(part, styles.under, part === target);
    },
    { signal },
  );
  document.addEventListener(
    "selectionchange",
    () => {
      for (const part of sleepers()) wakes(part, styles.selected, selects(part));
    },
    { signal },
  );
};

const textOf = (node: Node | null) =>
  (node instanceof Element ? node : node?.parentElement)?.closest('[role="presentation"]') ?? null;

const follows = (node: Node, other: Node) =>
  (other.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

interface Beside {
  readonly letters: Node;
  readonly far: number;
}

// The text on the left and on the right of the pointer, the nearest at its height that the window has laid out.
const beside = (node: HTMLElement, { clientX, clientY }: PointerEvent) => {
  let [left, right]: [Beside | null, Beside | null] = [null, null];
  for (const part of node.querySelectorAll(
    `.${styles.text ?? ""}:not(.${styles.asleep ?? ""}:not(.${styles.under ?? ""}, .${styles.selected ?? ""}))`,
  )) {
    const page = part.getBoundingClientRect();
    if (clientY < page.top || clientY > page.bottom) continue;
    for (const span of part.children) {
      const letters = span.firstChild;
      const text = span.getBoundingClientRect();
      if (letters === null || clientY < text.top || clientY > text.bottom) continue;
      if (text.left <= clientX) {
        const far = Math.max(0, clientX - text.right);
        if (left === null || far < left.far) left = { letters, far };
      } else if (right === null || text.left - clientX < right.far)
        right = { letters, far: text.left - clientX };
    }
  }
  return { left, right };
};

const endOf = (letters: Node) => ({ letters, offset: letters.textContent?.length ?? 0 });
const startOf = (letters: Node) => ({ letters, offset: 0 });

// Where a selection goes whose pointer is on no text: to the end of the text on the left, or to the start of that on
// the right. It stays in the column that it began in. Where no text is at that height, it takes all of its last one.
const goalOf = (
  { left, right }: ReturnType<typeof beside>,
  { anchorNode, anchorOffset, focusNode, focusOffset }: Selection,
) => {
  if (anchorNode === null || focusNode === null) return null;
  if (left === null && right === null) {
    const on =
      focusNode === anchorNode ? focusOffset >= anchorOffset : follows(focusNode, anchorNode);
    if (textOf(focusNode) === null) return null;
    return on ? endOf(focusNode) : startOf(focusNode);
  }
  if (right === null) return left === null ? null : endOf(left.letters);
  if (left === null || right.letters === anchorNode) return startOf(right.letters);
  const ahead = left.letters === anchorNode || follows(left.letters, anchorNode);
  const on = follows(right.letters, anchorNode) === ahead ? ahead : left.far < right.far;
  return on ? endOf(left.letters) : startOf(right.letters);
};

// The moving end of a selection goes to where the element under the pointer stands in the document. The space around
// the spans of a page is no text, so the end would stop before the last letters there, or go far away. While a mouse
// selects, nothing but text can be selected, and the end goes to the text beside the pointer.
export const dragsOverText = (node: HTMLElement, signal: AbortSignal) => {
  const root = document.documentElement;
  const release = () => root.classList.remove(styles.selecting ?? "");
  node.addEventListener(
    "pointerdown",
    (event) => {
      // The scrollbar is a part of node itself.
      if (event.pointerType !== "mouse" || event.button !== 0 || event.target === node) return;
      root.classList.add(styles.selecting ?? "");
      if (event.shiftKey || (event.target instanceof Node && textOf(event.target) !== null)) return;
      // A press beside a line begins at that line, and ends the selection there was.
      const { left, right } = beside(node, event);
      const on = left !== null && (right === null || left.far < right.far);
      const start = on ? endOf(left.letters) : right === null ? null : startOf(right.letters);
      getSelection()?.collapse(start?.letters ?? null, start?.offset);
    },
    { signal },
  );
  window.addEventListener(
    "pointermove",
    (event) => {
      if (!root.classList.contains(styles.selecting ?? "")) return;
      if (event.target instanceof Node && textOf(event.target) !== null) return;
      const selection = getSelection();
      if (selection === null || !node.contains(selection.anchorNode)) return;
      const goal = goalOf(beside(node, event), selection);
      if (goal !== null) selection.extend(goal.letters, goal.offset);
    },
    { signal },
  );
  for (const over of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(over, release, { signal });
  signal.addEventListener("abort", release);
};

// The parts of a page whose words Safari is helped to find. With the help it takes as long as without it for 20 parts,
// and 6 seconds in place of 0.7 for 158.
const mostSearched = 20;

// A finger that drags a handle of the selection sends no events. So the space around the spans is an element that
// stands beside the span the selection has come to, as in the viewer of pdf.js, and the selection takes that span to
// its end when the finger goes on past it.
export const handlesOverText = (node: HTMLElement, signal: AbortSignal) => {
  if (!matchMedia("(pointer: coarse)").matches) return;
  const gap = document.createElement("div");
  gap.className = styles.gap ?? "";
  // Safari selects the word under a finger that stays. It finds the start of a word that begins a span only after an
  // element in the flow that is no text. In a selection, that element would stretch what Safari shows as selected up to
  // the top of the page.
  const edge = document.createElement("div");
  let before: Range | null = null;
  document.addEventListener(
    "selectionchange",
    () => {
      const selection = getSelection();
      if (selection === null || selection.isCollapsed) {
        before = null;
        return gap.remove();
      }
      edge.remove();
      const range = selection.getRangeAt(0);
      const meets = (how: number) =>
        before !== null && range.compareBoundaryPoints(how, before) === 0;
      if (gap.isConnected && meets(Range.START_TO_START) && meets(Range.END_TO_END)) return;
      // An end that stays where it was is not the one that moves, also when the other one crosses it.
      const backward = meets(Range.END_TO_END) || meets(Range.START_TO_END);
      const [end, offset] = backward
        ? [range.startContainer, range.startOffset]
        : [range.endContainer, range.endOffset];
      if (!node.contains(end)) return gap.remove();
      before = range.cloneRange();
      const text = textOf(end);
      // A selection that has come to a span and has nothing of it yet does not take it.
      const none = offset === (backward ? (end.textContent?.length ?? 0) : 0);
      if (backward === none) text?.after(gap);
      else text?.before(gap);
    },
    { signal },
  );
  node.addEventListener(
    "pointerdown",
    ({ target }) => {
      gap.remove();
      const text = target instanceof Node ? textOf(target) : null;
      const page = text?.parentElement?.parentElement;
      if (page && page.getElementsByClassName(styles.text ?? "").length <= mostSearched)
        text.before(edge);
    },
    { signal },
  );
};
