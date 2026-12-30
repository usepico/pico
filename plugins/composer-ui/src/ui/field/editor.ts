import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import { history, redo, undo } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { SessionId } from "@usepico/transcript/api";
import { docOf, offsetAt, offsetIn, posAt, sliceOf, takesDraft, textOf } from "./text.ts";

// The element of the message field. The editor reports on it by events of its own, which the page's event
// handlers answer in the task of the key that caused them.
export const MessageField = Html.customElement({
  tag: "pico-message-field",
  events: {
    typed: Schema.Struct({ session: SessionId, text: Schema.String, n: Schema.Finite }),
    entered: Schema.Struct({ held: Schema.Boolean }),
  },
});

type Inner = {
  readonly domObserver: { readonly forceFlush: (always: boolean) => void };
  readonly input: { lastFocus: number };
};

// ProseMirror reads the text and the selection the browser made in a mutation callback and on selectionchange,
// which come after the task of the key that made them. It offers no public way to read them sooner, and it
// reads them itself only after a handler of ours has run.
const read = (view: EditorView) => (view as unknown as Inner).domObserver.forceFlush(true);

// A selection at the start of the document within 200 ms of a focus is taken for the browser's reset of it
// and put back where the state has it. A key pressed in the field is not that reset.
const keyIsNotAReset = (view: EditorView) => {
  (view as unknown as Inner).input.lastFocus = 0;
};

const newline = (view: EditorView) => {
  const tr = view.state.tr.deleteSelection();
  view.dispatch(tr.split(tr.selection.from).scrollIntoView());
};

// ProseMirror's own check of a Mac, which includes the iPhone and the iPad.
const onMac = () => /Mac|iP(hone|[oa]d)/u.test(navigator.platform);

type Key = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
};

// Which way a key deletes: -1 backward, 1 forward, 0 not a deletion. Ctrl+H and Ctrl+D delete on a Mac only.
const deletes = (event: Key) => {
  if (event.key === "Backspace") return -1;
  if (event.key === "Delete") return event.shiftKey || event.metaKey ? 0 : 1;
  if (!onMac() || !event.ctrlKey || event.altKey || event.metaKey) return 0;
  return event.key === "h" ? -1 : event.key === "d" ? 1 : 0;
};

// ProseMirror cancels a deletion at the edge of a line and across lines and leaves the deleting to a keymap,
// and a textarea does it for every key that deletes: Backspace, Delete and the Alt, Cmd and Ctrl variants.
const deleteKey = (view: EditorView, event: Key & { readonly preventDefault: () => void }) => {
  const dir = deletes(event);
  if (dir === 0) return false;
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

// Run by ProseMirror after it has read the selection the browser made, which a handler of the DOM event
// would see late. Undo and redo are keys of the page's field because the browser's own undo knows none of
// the changes ProseMirror makes, such as a paste or a join of lines, and fires no redo for an undo of its own.
const keyDown = (view: EditorView, event: Key & { readonly preventDefault: () => void }) => {
  if (deleteKey(view, event)) return true;
  const mod = onMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key === "z") return (event.shiftKey ? redo : undo)(view.state, view.dispatch);
  return key === "y" && redo(view.state, view.dispatch);
};

const plugins = [history()];

// The number of each change reported, which no two editors of a page share.
let reported = 0;

// ProseMirror cancels these keys itself, which hides them from the page's shortcuts. The beforeinput handler
// refuses the formatting the browser does for Mod+B and Mod+I.
const leftToPage = (event: {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly key: string;
}) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  (/^[bi]$/iu.test(event.key) || (onMac() && /^y$/iu.test(event.key)));

const emptyDoc = (doc: { readonly content: { readonly size: number } }) => doc.content.size === 2;

// The message field: a ProseMirror editor of plain text on the element the view renders, which is the
// element that takes the focus. `text` is what the draft shows and `seen` the number of the last change of
// the editor whose text the draft holds.
export const MessageEditor = Mount.make(
  "pico/composer-ui/MessageEditor",
  {
    args: { session: SessionId, text: Schema.String, seen: Schema.Finite },
  },
  (node: typeof EditorView.prototype.dom, args, changes) =>
    Effect.gen(function* () {
      const emit = (name: string, detail: object) =>
        node.dispatchEvent(
          new (node.ownerDocument.defaultView as unknown as typeof globalThis).CustomEvent(name, {
            detail,
          }),
        );
      let latest = 0;
      let touchedAt = 0;
      const ended = yield* Queue.unbounded<void>();
      let shown = args;
      let session = args.session;

      const stateOf = (text: string, anchor?: number, head?: number) => {
        const doc = docOf(text);
        const end = doc.content.size - 1;
        return EditorState.create({
          doc,
          plugins,
          selection: TextSelection.create(doc, anchor ?? end, head ?? anchor ?? end),
        });
      };

      const view = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new EditorView(
              { mount: node },
              {
                state: stateOf(args.text),
                attributes: (state) => (emptyDoc(state.doc) ? { "data-empty": "" } : {}),
                handleKeyDown: keyDown,
                clipboardTextParser: sliceOf,
                clipboardTextSerializer: (slice) =>
                  slice.content.textBetween(0, slice.content.size, "\n"),
                handleDOMEvents: {
                  keydown: (editor, event) => {
                    if (event.key === "Escape" || leftToPage(event)) return true;
                    if (editor.composing || event.isComposing || event.keyCode === 229)
                      return false;
                    keyIsNotAReset(editor);
                    read(editor);
                    if (event.key !== "Enter") return false;
                    event.preventDefault();
                    if (event.shiftKey) newline(editor);
                    else emit("entered", { held: event.repeat });
                    return true;
                  },
                  touchstart: (_editor, event) => {
                    touchedAt = event.timeStamp;
                    return false;
                  },
                  // iOS puts the caret of a tap at the edge of the nearest word, ProseMirror leaves a tap to it,
                  // and a textarea puts the caret where the finger is.
                  mousedown: (editor, event) => {
                    if (event.timeStamp - touchedAt > 300 || event.detail !== 1) return false;
                    const at = editor.posAtCoords({ left: event.clientX, top: event.clientY });
                    if (at !== null)
                      editor.dispatch(
                        editor.state.tr.setSelection(
                          TextSelection.near(editor.state.doc.resolve(at.pos)),
                        ),
                      );
                    return false;
                  },
                  paste: (editor, event) => {
                    if (event.defaultPrevented) return true;
                    const text = event.clipboardData?.getData("text/plain");
                    if (text === undefined) return false;
                    event.preventDefault();
                    if (text !== "")
                      editor.dispatch(
                        editor.state.tr
                          .replaceSelection(sliceOf(text))
                          .scrollIntoView()
                          .setMeta("paste", true)
                          .setMeta("uiEvent", "paste"),
                      );
                    return true;
                  },
                  drop: (editor, event) => {
                    if (editor.dragging) return false;
                    const text = event.dataTransfer?.getData("text/plain") ?? "";
                    if (text === "") return false;
                    event.preventDefault();
                    const at = editor.posAtCoords({ left: event.clientX, top: event.clientY });
                    const tr = editor.state.tr;
                    if (at !== null) tr.setSelection(TextSelection.near(tr.doc.resolve(at.pos)));
                    editor.dispatch(
                      tr
                        .replaceSelection(sliceOf(text))
                        .scrollIntoView()
                        .setMeta("uiEvent", "drop"),
                    );
                    editor.focus();
                    return true;
                  },
                  beforeinput: (_editor, event) => {
                    if (!event.inputType.startsWith("format")) return false;
                    event.preventDefault();
                    return true;
                  },
                  compositionend: () => {
                    Queue.offerUnsafe(ended, undefined);
                    return false;
                  },
                },
                dispatchTransaction: (tr) => {
                  const before = textOf(view.state.doc);
                  view.updateState(view.state.apply(tr));
                  const after = textOf(view.state.doc);
                  if (tr.docChanged && after !== before) {
                    latest = ++reported;
                    emit("typed", { session, text: after, n: latest });
                  }
                },
              },
            ),
        ),
        (editor) => Effect.sync(() => editor.destroy()),
      );

      // ProseMirror writes "true", which makes the accessibility tree call the field rich text.
      view.dom.setAttribute("contenteditable", "plaintext-only");

      // A textarea gives a copy, a cut and a drag the text and nothing else, and ProseMirror adds its own HTML.
      // This listener comes after ProseMirror's, which the view added when it was made.
      const plain = (event: Event) => {
        const { clipboardData, dataTransfer } = event as {
          readonly clipboardData?: { readonly clearData: (format: string) => void } | null;
          readonly dataTransfer?: { readonly clearData: (format: string) => void } | null;
        };
        (clipboardData ?? dataTransfer)?.clearData("text/html");
      };
      const plainOf = ["copy", "cut", "dragstart"] as const;
      for (const type of plainOf) view.dom.addEventListener(type, plain);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const type of plainOf) view.dom.removeEventListener(type, plain);
        }),
      );

      function reconcile() {
        if (view.composing) return;
        const { doc, selection } = view.state;
        const current = textOf(doc);
        if (shown.session !== session) {
          session = shown.session;
          latest = 0;
          view.updateState(stateOf(shown.text));
          return;
        }
        if (!takesDraft(latest, shown.seen, current, shown.text)) return;
        const atEnd =
          !view.hasFocus() || (selection.empty && selection.head === doc.content.size - 1);
        const next = docOf(shown.text);
        const at = (pos: number) => posAt(next, offsetIn(current, shown.text, offsetAt(doc, pos)));
        view.updateState(
          atEnd
            ? stateOf(shown.text)
            : stateOf(shown.text, at(selection.anchor), at(selection.head)),
        );
      }

      yield* Stream.fromQueue(ended).pipe(
        Stream.runForEach(() =>
          Effect.sleep("30 millis").pipe(Effect.andThen(Effect.sync(reconcile))),
        ),
        Effect.forkScoped,
      );

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          shown = next;
          reconcile();
        }),
      ).pipe(Effect.forkScoped);
      return yield* Effect.never;
    }),
);
