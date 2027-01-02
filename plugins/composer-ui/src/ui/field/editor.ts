import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import { closeHistory, history, redo, undo } from "prosemirror-history";
import { EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { PopupHandler } from "../../api.ts";
import { PopupHost } from "./popup-host.ts";
import { SessionId } from "@usepico/transcript/api";
import { deleteBesideChip, deleteKey, type Key, leftToPage, onMac } from "./keys.ts";
import { makePointing } from "./pointing.ts";
import { makePopup } from "./popup.ts";
import type { Handler } from "./popup-state.ts";
import {
  docOf,
  offsetAt,
  offsetIn,
  posAt,
  sliceOf,
  takesDraft,
  textOf,
  textOfSlice,
} from "./text.ts";

// The element of the message field. The editor reports on it by events of its own, which the page's event
// handlers answer in the task of the key that caused them.
export const MessageField = Html.customElement({
  tag: "pico-message-field",
  events: {
    typed: Schema.Struct({ session: SessionId, text: Schema.String, n: Schema.Finite }),
    entered: Schema.Struct({ held: Schema.Boolean }),
    escaped: Schema.Struct({}),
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

const chipsIn = (doc: Transaction["doc"]) => {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === "mention") count++;
    return true;
  });
  return count;
};

// A change that takes a chip away is an undo step of its own, so that an undo brings the chip back whatever came
// right before or after it, a paste of the chip or typing included.
const apart = (state: EditorState, tr: Transaction) => {
  if (!tr.docChanged || chipsIn(tr.before) <= chipsIn(tr.doc)) return state.apply(tr);
  const closed = state.apply(closeHistory(state.tr)).apply(tr);
  return closed.apply(closeHistory(closed.tr));
};

const emptyDoc = (doc: { readonly content: { readonly size: number } }) => doc.content.size === 2;

// The message field: a ProseMirror editor of plain text on the element the view renders, which is the
// element that takes the focus. `text` is what the draft shows and `seen` the number of the last change of
// the editor whose text the draft holds. A session whose draft had the one before it in `earlier` is the same draft.
export const MessageEditor = Mount.make(
  "pico/composer-ui/MessageEditor",
  {
    args: {
      session: SessionId,
      earlier: Schema.Array(SessionId),
      text: Schema.String,
      seen: Schema.Finite,
      // Whether the field takes the focus as it is drawn, as the edit of a message does when a press opens it.
      focus: Schema.Boolean,
    },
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
      const pointing = makePointing();
      const ended = yield* Queue.unbounded<void>();
      let shown = args;
      let session = args.session;
      const host = yield* PopupHost;
      const context = yield* Effect.context<never>();
      let handlers: ReadonlyArray<Handler> = [];

      const stateOf = (text: string, anchor?: number, head?: number) => {
        const doc = docOf(text);
        const end = doc.content.size - 1;
        return EditorState.create({
          doc,
          plugins,
          selection: TextSelection.create(doc, anchor ?? end, head ?? anchor ?? end),
        });
      };

      // Whether a press of the pointer is what focuses the field: the press puts the caret where it lands.
      let pressed = false;
      let popup: ReturnType<typeof makePopup> | undefined;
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
                clipboardTextSerializer: textOfSlice,
                handleDOMEvents: {
                  keydown: (editor, event) => {
                    const typing = editor.composing || event.isComposing || event.keyCode === 229;
                    if (event.key === "Escape" && !typing && popup?.key(event) === true)
                      return true;
                    if (event.key === "Escape" && !typing) emit("escaped", {});
                    if (event.key === "Escape" || leftToPage(event)) return true;
                    if (typing) return false;
                    keyIsNotAReset(editor);
                    read(editor);
                    if (popup?.key(event) === true) return true;
                    if (event.key !== "Enter") return false;
                    event.preventDefault();
                    if (event.shiftKey) newline(editor);
                    else emit("entered", { held: event.repeat });
                    return true;
                  },
                  touchstart: (_editor, event) => {
                    pressed = true;
                    return pointing.touchstart(event);
                  },
                  mousedown: (editor, event) => {
                    pressed = true;
                    return pointing.mousedown(editor, event);
                  },
                  paste: (editor, event) => {
                    if (event.defaultPrevented) return true;
                    if (editor.composing) return false;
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
                  drop: () => true,
                  // ProseMirror moves the browser's caret to its own selection 20 ms after a focus. A focus that
                  // no press made is not left to that, or a key typed in those 20 ms lands in front of the text.
                  focus: (editor) => {
                    if (!pressed) editor.focus();
                    pressed = false;
                    popup?.refresh();
                    return false;
                  },
                  blur: () => {
                    pressed = false;
                    popup?.refresh();
                    return false;
                  },
                  // The on-screen keyboard of a phone may delete with a beforeinput and no keydown that tells which key.
                  beforeinput: (editor, event) => {
                    if (event.inputType.startsWith("format")) {
                      event.preventDefault();
                      return true;
                    }
                    const dir = event.inputType.endsWith("Backward")
                      ? -1
                      : event.inputType.endsWith("Forward")
                        ? 1
                        : 0;
                    if (
                      dir === 0 ||
                      !event.inputType.startsWith("delete") ||
                      editor.composing ||
                      event.isComposing ||
                      !deleteBesideChip(editor, dir, event.inputType.includes("Line"))
                    )
                      return false;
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
                  view.updateState(apart(view.state, tr));
                  const after = textOf(view.state.doc);
                  if (tr.docChanged && after !== before) {
                    latest = ++reported;
                    emit("typed", { session, text: after, n: latest });
                  }
                  popup?.mapped(tr);
                  if (pointing.tapped(view, tr)) return;
                  popup?.refresh();
                },
              },
            ),
        ),
        (editor) => Effect.sync(() => editor.destroy()),
      );

      popup = makePopup({
        view,
        handlers: () => handlers,
        skipped: host.skipped,
        session: () => session,
        run: Effect.runForkWith(context),
        enter: () => emit("entered", { held: false }),
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => popup?.destroy()));
      if (args.focus) view.focus();
      yield* Stream.runForEach(host.list, (list) =>
        Effect.sync(() => {
          handlers = list.flatMap(({ type }) =>
            Option.match(Context.getOption(context, PopupHandler(type)), {
              onNone: () => [],
              onSome: (service) => [{ type, service }],
            }),
          );
          popup?.refresh();
        }),
      ).pipe(Effect.forkScoped);

      // ProseMirror writes "true", which makes the accessibility tree call the field rich text.
      view.dom.setAttribute("contenteditable", "plaintext-only");

      // A textarea gives a copy, a cut and a drag out of it the text and nothing else, and ProseMirror adds its own HTML.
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

      const install = (state: EditorState) => {
        view.updateState(state);
        popup?.refresh();
      };

      function reconcile() {
        if (view.composing) return;
        const { doc, selection } = view.state;
        const current = textOf(doc);
        if (shown.session !== session) {
          const moved = shown.earlier.includes(session);
          session = shown.session;
          if (!moved) {
            latest = 0;
            install(stateOf(shown.text));
            return;
          }
          popup?.refresh();
        }
        if (!takesDraft(latest, shown.seen, current, shown.text)) return;
        const atEnd =
          !view.hasFocus() || (selection.empty && selection.head === doc.content.size - 1);
        const next = docOf(shown.text);
        const at = (pos: number) => posAt(next, offsetIn(current, shown.text, offsetAt(doc, pos)));
        install(
          atEnd
            ? stateOf(shown.text)
            : stateOf(shown.text, at(selection.anchor), at(selection.head)),
        );
      }

      yield* Stream.fromQueue(ended).pipe(
        Stream.runForEach(() =>
          Effect.sleep("30 millis").pipe(
            Effect.andThen(
              Effect.sync(() => {
                reconcile();
                popup?.refresh();
              }),
            ),
          ),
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
