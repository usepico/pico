import { TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { lineOf, snappedToWord } from "./text.ts";

// Where a click or a tap puts the caret, which a chip and iOS both need decided apart from the browser.
export const makePointing = () => {
  let touchedAt = 0;
  let touchedX = 0;

  const caretNextTo = (view: EditorView, chip: Element, x: number) => {
    const at = view.posAtDOM(chip, 0);
    const box = chip.getBoundingClientRect();
    view.focus();
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.near(view.state.doc.resolve(x < box.left + box.width / 2 ? at : at + 1)),
      ),
    );
  };

  return {
    touchstart: (event: TouchEvent) => {
      touchedAt = event.timeStamp;
      touchedX = event.touches[0]?.clientX ?? 0;
      return false;
    },
    // A click on a chip puts the caret beside it. iOS puts the caret of a tap inside a word at the end of the word,
    // and ProseMirror leaves the tap to it. A textarea puts it at the start in the first fifth of the word, as
    // measured on iOS 18.
    mousedown: (view: EditorView, event: MouseEvent) => {
      const chip = (event.target as Element | null)?.closest?.("[data-mention]");
      if (chip !== null && chip !== undefined && view.dom.contains(chip)) {
        event.preventDefault();
        caretNextTo(view, chip, event.clientX);
        return true;
      }
      if (event.timeStamp - touchedAt > 300 || event.detail !== 1) return false;
      const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (at !== null) {
        const $at = view.state.doc.resolve(at.pos);
        const snapped = snappedToWord(lineOf($at.parent), $at.parentOffset);
        view.dispatch(
          view.state.tr.setSelection(
            TextSelection.near(view.state.doc.resolve($at.start() + snapped)),
          ),
        );
      }
      return false;
    },
    // iOS selects a chip that a tap lands on, and typing then replaces it: a tap puts the caret beside it.
    // Answers whether it did.
    tapped: (view: EditorView, tr: Transaction) => {
      const { from, to } = view.state.selection;
      if (
        !tr.selectionSet ||
        tr.docChanged ||
        to - from !== 1 ||
        view.state.doc.nodeAt(from)?.type.name !== "mention" ||
        performance.now() - touchedAt >= 1000
      )
        return false;
      const box = (view.nodeDOM(from) as Element | null)?.getBoundingClientRect();
      const after = box !== undefined && touchedX >= box.left + box.width / 2;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, after ? to : from)),
      );
      return true;
    },
  };
};
