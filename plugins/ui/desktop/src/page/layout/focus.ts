import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

const contentLoads = "10 seconds";

type Step = "stop" | "retry" | "landed";

const nextFrame = Effect.callback<void>((resume) => {
  const frame = requestAnimationFrame(() => resume(Effect.void));
  return Effect.sync(() => cancelAnimationFrame(frame));
});

// Runs `step` until the focus has landed and has survived the next frame, or the person has moved it. An
// element takes no focus until dockview's frame shows its Panel, and that same frame may still hide what
// was shown before, so a step is tried again at each frame as well as every 20 ms, and a landing counts
// once a frame has passed over it.
const untilLanded = (step: () => Step) =>
  Effect.gen(function* () {
    for (;;) {
      const now = step();
      if (now === "stop") return;
      if (now === "landed") {
        yield* nextFrame;
        if (step() !== "retry") return;
      } else
        yield* nextFrame.pipe(
          Effect.timeoutOrElse({ duration: "20 millis", orElse: () => Effect.void }),
        );
    }
  }).pipe(Effect.timeoutOption(contentLoads), Effect.asVoid);

// Where the focus is when a step finds it moved by something other than the person: on the page itself,
// which is where it falls when the element that had it is hidden or removed. A tab's title is never hidden
// that way, so a focus on the page after the title had it is where the person put it.
const withNobody = (active: Element | null) => active === null || active === document.body;

// Moves the focus to the element with data-autofocus in the content of the tab a person has just opened,
// unless the person types in a field or moves the focus meanwhile. The content may still have to load.
export const focusOpened = (content: HTMLElement) =>
  Effect.suspend(() => {
    const from = document.activeElement;
    const typing = from?.matches("input, textarea, [contenteditable]") === true;
    if (!navigator.userActivation.isActive || typing) return Effect.void;
    let ours: Element | null = null;
    return untilLanded(() => {
      const active = document.activeElement;
      if (!(ours === null ? active === from : active === ours) && !withNobody(active))
        return "stop";
      const field = content.querySelector<HTMLElement>("[data-autofocus]");
      field?.focus();
      if (field === null || document.activeElement !== field) return "retry";
      ours = field;
      return "landed";
    });
  });

// Puts the focus where a click on a tab a shortcut has just shown would: on the tab's title, which a click
// focuses, at once so that keys work, and in the element with data-autofocus of its content once that
// appears, so that typing works, unless the person moves the focus meanwhile. A focus already inside the
// content stays. With `pull` the element with data-autofocus gets the focus from anywhere in the tab, and
// stays alone only when it has the focus already, while a content without such an element keeps a focus
// inside it as it is.
export const focusShown = (content: HTMLElement, title: () => HTMLElement | null, pull = false) =>
  Effect.suspend(() => {
    const fieldOf = () => content.querySelector<HTMLElement>("[data-autofocus]");
    const inside = content.contains(document.activeElement);
    const start = fieldOf();
    if (inside && (!pull || start === null || document.activeElement === start)) return Effect.void;
    const before = document.activeElement;
    let ours: Element | null = null;
    let inField = false;
    return untilLanded(() => {
      const active = document.activeElement;
      const mine = ours === null ? active === before : active === ours;
      if (!mine && !(withNobody(active) && (ours === null || inField))) return "stop";
      const field = fieldOf();
      const target = field ?? title();
      target?.focus();
      if (document.activeElement === target) ours = target;
      if (target === null) return "landed";
      inField = inField || (field !== null && document.activeElement === field);
      return field !== null && document.activeElement === field ? "landed" : "retry";
    });
  });

// The selection of a field as offsets into its text: a text field's own, or a contenteditable's, whose
// lines are its children.
type Selection = readonly [anchor: number, focus: number];

const lineLength = (line: Element) => line.textContent?.length ?? 0;

const offsetOf = (root: HTMLElement, node: Node, offset: number) => {
  const lines = [...root.children];
  const at = node === root ? offset : lines.findIndex((line) => line.contains(node));
  let before = 0;
  for (const line of lines.slice(0, at)) before += lineLength(line) + 1;
  const line = lines[at];
  if (node === root || line === undefined) return before;
  const range = document.createRange();
  range.setStart(line, 0);
  range.setEnd(node, offset);
  return before + range.toString().length;
};

const pointAt = (root: HTMLElement, offset: number): readonly [Node, number] => {
  let rest = offset;
  for (const line of root.children) {
    if (rest <= lineLength(line)) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
        const length = text.textContent?.length ?? 0;
        if (rest <= length) return [text, rest];
        rest -= length;
      }
      return [line, 0];
    }
    rest -= lineLength(line) + 1;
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
