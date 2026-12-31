import type { EditorView } from "prosemirror-view";

// ProseMirror's own check of a Mac, which includes the iPhone and the iPad.
export const onMac = () => /Mac|iP(hone|[oa]d)/u.test(navigator.platform);

export type Key = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
};

// Which way a key deletes: -1 backward, 1 forward, 0 not a deletion. Ctrl+H, Ctrl+D and Cmd+Backspace delete on a Mac
// only: the Meta key of Windows and Linux deletes nothing.
const deletes = (event: Key) => {
  if (event.metaKey && !onMac()) return 0;
  if (event.key === "Backspace") return -1;
  if (event.key === "Delete") return event.shiftKey || event.metaKey ? 0 : 1;
  if (!onMac() || !event.ctrlKey || event.altKey || event.metaKey) return 0;
  return event.key === "h" ? -1 : event.key === "d" ? 1 : 0;
};

// A deletion beside a chip takes the chip whole, and one that deletes by line takes the line's text up to the caret too.
export const deleteBesideChip = (view: EditorView, dir: -1 | 1, byLine: boolean) => {
  const { selection } = view.state;
  if (!selection.empty) return false;
  const { $from } = selection;
  const beside = dir < 0 ? $from.nodeBefore : $from.nodeAfter;
  if (beside?.type.name !== "mention") return false;
  const edge = byLine ? (dir < 0 ? $from.start() : $from.end()) : $from.pos + dir * beside.nodeSize;
  view.dispatch(
    view.state.tr.delete(Math.min(edge, $from.pos), Math.max(edge, $from.pos)).scrollIntoView(),
  );
  return true;
};

// ProseMirror cancels a deletion at the edge of a line and across lines and leaves the deleting to a keymap,
// and a textarea does it for every key that deletes: Backspace, Delete and the Alt, Cmd and Ctrl variants.
export const deleteKey = (
  view: EditorView,
  event: Key & { readonly preventDefault: () => void },
) => {
  const dir = deletes(event);
  if (dir === 0) return false;
  if (deleteBesideChip(view, dir < 0 ? -1 : 1, event.metaKey)) {
    event.preventDefault();
    return true;
  }
  const { selection, doc } = view.state;
  const tr = view.state.tr;
  if (!selection.empty) tr.deleteSelection();
  else {
    const { $from } = selection;
    if (dir < 0 && $from.parentOffset === 0 && $from.index(0) > 0) tr.join($from.before());
    else if (
      dir > 0 &&
      $from.parentOffset === $from.parent.content.size &&
      $from.index(0) < doc.childCount - 1
    )
      tr.join($from.after());
    else return false;
  }
  event.preventDefault();
  view.dispatch(tr.scrollIntoView());
  return true;
};

// ProseMirror cancels these keys itself, which hides them from the page's shortcuts. The beforeinput handler
// refuses the formatting the browser does for Mod+B and Mod+I.
export const leftToPage = (event: {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly key: string;
}) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  (/^[bi]$/iu.test(event.key) || (onMac() && /^y$/iu.test(event.key)));
