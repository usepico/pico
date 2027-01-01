import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

// The selection of a field as offsets into its text: a text field's own, or a contenteditable's, whose
// lines are its children.
type Selection = readonly [anchor: number, focus: number];

// An element the user cannot edit, such as a chip, counts as one character, since the caret steps over it whole.
const isUnit = (node: Node) =>
  node instanceof Element && node.getAttribute("contenteditable") === "false";

const lengthOf = (node: Node): number =>
  isUnit(node)
    ? 1
    : node.nodeType === Node.TEXT_NODE
      ? (node.textContent?.length ?? 0)
      : [...node.childNodes].reduce((sum, child) => sum + lengthOf(child), 0);

const offsetOf = (root: HTMLElement, node: Node, offset: number) => {
  const lines = [...root.children];
  const at = node === root ? offset : lines.findIndex((line) => line.contains(node));
  let before = 0;
  for (const line of lines.slice(0, at)) before += lengthOf(line) + 1;
  const line = lines[at];
  if (node === root || line === undefined) return before;
  const range = document.createRange();
  range.setStart(line, 0);
  range.setEnd(node, offset);
  return before + lengthOf(range.cloneContents());
};

// The point `rest` characters into `parent`, or what is left of `rest` when `parent` holds fewer.
const pointIn = (parent: Node, rest: number): readonly [Node, number] | number => {
  let left = rest;
  let after = 0;
  for (const [index, child] of [...parent.childNodes].entries()) {
    if (isUnit(child)) {
      if (left === 0) return [parent, index];
      left -= 1;
      after = index + 1;
    } else if (child.nodeType === Node.TEXT_NODE) {
      const length = child.textContent?.length ?? 0;
      if (left <= length) return [child, left];
      left -= length;
      after = index + 1;
    } else if (child.childNodes.length > 0) {
      const found = pointIn(child, left);
      if (typeof found !== "number") return found;
      left = found;
      after = index + 1;
    }
  }
  return left === 0 ? ([parent, after] as const) : left;
};

const pointAt = (root: HTMLElement, offset: number): readonly [Node, number] => {
  let rest = offset;
  for (const line of root.children) {
    if (rest <= lengthOf(line)) {
      const found = pointIn(line, rest);
      return typeof found === "number" ? [line, 0] : found;
    }
    rest -= lengthOf(line) + 1;
  }
  return [root, root.childNodes.length];
};

const selectionOf = (field: HTMLElement): Selection | undefined => {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    return [field.selectionStart ?? 0, field.selectionEnd ?? 0];
  const selection = getSelection();
  if (!field.isContentEditable || selection?.anchorNode == null || selection.focusNode == null)
    return undefined;
  return [
    offsetOf(field, selection.anchorNode, selection.anchorOffset),
    offsetOf(field, selection.focusNode, selection.focusOffset),
  ];
};

const select = (field: HTMLElement, [anchor, focus]: Selection) => {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    field.setSelectionRange(anchor, focus);
  else if (field.isContentEditable) {
    const [anchorNode, anchorOffset] = pointAt(field, anchor);
    const [focusNode, focusOffset] = pointAt(field, focus);
    getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }
};

// What a tab's content had the focus on, to give it back once a tab that shows other props builds its
// content again: the element by its label, or else the one that asks for the focus, with its selection.
export const focusIn = (content: HTMLElement) => {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !content.contains(active)) return undefined;
  const label = active.getAttribute("aria-label");
  return {
    find: (inside: HTMLElement) =>
      inside.querySelector<HTMLElement>(
        label === null ? "[data-autofocus]" : `[aria-label=${JSON.stringify(label)}]`,
      ),
    selection: selectionOf(active),
  };
};

export const refocus = (content: HTMLElement, had: NonNullable<ReturnType<typeof focusIn>>) =>
  Effect.sync(() => {
    const field = had.find(content);
    field?.focus();
    if (field !== null && had.selection !== undefined) select(field, had.selection);
    return field !== null && document.activeElement === field;
  }).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOption("2 seconds"),
    Effect.asVoid,
  );
