import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { closeHistory } from "prosemirror-history";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { SessionId } from "@usepico/transcript/api";
import type { Opened, PopupService, Row } from "../../key.ts";
import { type Display, isChoice, makeList } from "./popup-list.ts";
import { offsetAt, posAt, sliceOf, textOf } from "./text.ts";

export interface Handler {
  readonly type: string;
  readonly service: PopupService;
}

const staleFor = "200 millis";
const keyWaitsFor = "1 second";

const Rows = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    detail: Schema.optionalKey(Schema.String),
    group: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
  }),
);
const decodeRows = Schema.decodeUnknownOption(Rows);

interface Current {
  readonly handler: Handler;
  readonly opened: Opened;
  // The rows the popup answered for `opened`, or the earlier range's while `answered` is false.
  rows: ReadonlyArray<Row>;
  answered: boolean;
  // 200 ms passed without an answer: the earlier rows are gone and the list says it is loading.
  waited: boolean;
  // The index in `rows` of the row Enter takes, or -1 when no row can be chosen.
  active: number;
}

export interface Key {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly repeat: boolean;
  readonly preventDefault: () => void;
}

const sameRange = (a: Opened, b: Opened) =>
  a.from === b.from && a.to === b.to && a.query === b.query && a.next === b.next;

const pluginOf = (type: string) => type.slice(0, Math.max(0, type.lastIndexOf("/")));

const isRange = (text: string, opened: Opened) =>
  Number.isInteger(opened.from) &&
  Number.isInteger(opened.to) &&
  opened.from >= 0 &&
  opened.from <= opened.to &&
  opened.to <= text.length &&
  typeof opened.query === "string" &&
  typeof opened.next === "string";

// The popup over the message field. It lives beside ProseMirror's view because a key must be decided in the task of
// its keydown, from the text the field holds then and the rows that answered its range.
export const makePopup = (host: {
  readonly view: EditorView;
  readonly handlers: () => ReadonlyArray<Handler>;
  readonly skipped: Set<string>;
  readonly session: () => SessionId;
  readonly run: (effect: Effect.Effect<void>) => Fiber.Fiber<void>;
  readonly enter: () => void;
}) => {
  const { view } = host;
  const list = makeList(view, (row) => pick(row));

  let current: Current | null = null;
  let fiber: Fiber.Fiber<void> | null = null;
  let dismissed: { readonly type: string; readonly from: number } | null = null;
  let pending: {
    readonly key: "Enter" | "Tab";
    readonly cancel: () => void;
    readonly state: EditorView["state"];
  } | null = null;
  let stopWaiting: (() => void) | null = null;

  const later = (after: Duration.Input, run: () => void) => {
    const timer = host.run(Effect.sleep(after).pipe(Effect.andThen(Effect.sync(run))));
    return () => timer.interruptUnsafe();
  };

  const display = (): Display => {
    if (current === null) return { _tag: "Hidden" };
    if (current.answered)
      return current.rows.length === 0
        ? { _tag: "Hidden" }
        : { _tag: "Live", rows: current.rows, active: current.active };
    if (current.waited) return { _tag: "Loading" };
    return current.rows.length === 0 ? { _tag: "Hidden" } : { _tag: "Stale", rows: current.rows };
  };

  const draw = () => list.show(display());

  const interrupt = () => {
    const old = fiber;
    fiber = null;
    if (old !== null) old.interruptUnsafe();
    stopWaiting?.();
    stopWaiting = null;
  };

  const cancelPending = () => {
    pending?.cancel();
    pending = null;
  };

  const close = () => {
    interrupt();
    cancelPending();
    current = null;
    draw();
  };

  const skip = (handler: Handler, why: string) => {
    if (host.skipped.has(handler.type)) return;
    host.skipped.add(handler.type);
    const plugin = pluginOf(handler.type);
    host.run(
      Effect.logWarning(`${plugin}: ${handler.type} is skipped, ${why}`).pipe(
        Effect.annotateLogs({ plugin }),
      ),
    );
    if (current?.handler === handler) close();
  };

  function pick(row: Row) {
    if (current === null || !current.answered || row.text === undefined) return;
    const { from, to } = current.opened;
    const { state } = view;
    const a = posAt(state.doc, from);
    const b = posAt(state.doc, to);
    const tr = closeHistory(state.tr.replace(a, b, sliceOf(row.text)));
    tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(b, 1)), -1));
    interrupt();
    cancelPending();
    current = null;
    draw();
    view.dispatch(tr.scrollIntoView().setMeta("uiEvent", "input"));
    view.dispatch(closeHistory(view.state.tr));
    view.focus();
  }

  const answer = (mine: Current, answered: unknown) => {
    if (current !== mine) return;
    const rows = Option.getOrUndefined(decodeRows(answered));
    if (rows === undefined) {
      skip(mine.handler, "its rows are not { id, label, detail?, group?, text? }");
      return;
    }
    const was = mine.rows[mine.active]?.id;
    mine.rows = rows;
    mine.answered = true;
    stopWaiting?.();
    stopWaiting = null;
    const kept = was === undefined ? -1 : rows.findIndex((row) => row.id === was && isChoice(row));
    mine.active = kept === -1 ? rows.findIndex(isChoice) : kept;
    const asked = pending?.key ?? null;
    cancelPending();
    draw();
    if (asked === null) return;
    const chosen = rows[mine.active];
    if (chosen !== undefined) pick(chosen);
    else if (asked === "Enter") host.enter();
  };

  const start = (next: Current) => {
    interrupt();
    cancelPending();
    current = next;
    const mine = next;
    stopWaiting = later(staleFor, () => {
      if (current !== mine || mine.answered) return;
      mine.waited = true;
      draw();
    });
    fiber = host.run(
      Stream.runForEach(next.handler.service.rows(next.opened, host.session()), (rows) =>
        Effect.sync(() => answer(mine, rows)),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (current === mine) skip(mine.handler, Cause.pretty(cause));
          }),
        ),
      ),
    );
  };

  // The first popup in the list whose `open` answers a range, skipping one that throws or answers a bad range.
  const found = (text: string, caret: number) => {
    for (const handler of host.handlers()) {
      if (host.skipped.has(handler.type)) continue;
      let opened: Opened | null = null;
      try {
        opened = handler.service.open({ text, caret });
      } catch (error) {
        skip(handler, `it threw ${String(error)}`);
        continue;
      }
      if (opened === null) continue;
      if (isRange(text, opened)) return { handler, opened };
      skip(handler, "its range is not inside the text");
    }
    return null;
  };

  // Run after every change of the state or the focus: finds the range a popup would replace, and the rows for it.
  const refresh = () => {
    if (view.composing) return;
    const { state } = view;
    if (
      pending !== null &&
      (pending.state.doc !== state.doc || !pending.state.selection.eq(state.selection))
    )
      cancelPending();
    const { selection, doc: content } = view.state;
    const caret = selection.empty && view.hasFocus() ? offsetAt(content, selection.head) : null;
    const next = caret === null ? null : found(textOf(content), caret);
    if (next === null) {
      dismissed = null;
      if (current !== null) close();
      return;
    }
    if (
      dismissed !== null &&
      dismissed.type === next.handler.type &&
      dismissed.from === next.opened.from
    ) {
      if (current !== null) close();
      return;
    }
    dismissed = null;
    if (
      current !== null &&
      current.handler === next.handler &&
      sameRange(current.opened, next.opened)
    ) {
      draw();
      return;
    }
    const earlier = current !== null && current.handler === next.handler ? current.rows : [];
    start({ ...next, rows: earlier, answered: false, waited: false, active: -1 });
    draw();
  };

  const moved = (by: number) => {
    if (current === null || display()._tag !== "Live") return;
    const { rows } = current;
    let at = current.active;
    for (let step = 0; step < rows.length; step++) {
      at = (at + by + rows.length) % rows.length;
      if (rows[at] !== undefined && isChoice(rows[at] as Row)) break;
    }
    current.active = at;
    draw();
  };

  // True when the key belongs to the list. `composing` keys never get here.
  const key = (event: Key) => {
    if (current === null) return false;
    const shown = display()._tag !== "Hidden";
    const plain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === "Escape") {
      if (!shown) return false;
      dismissed = { type: current.handler.type, from: current.opened.from };
      event.preventDefault();
      close();
      return true;
    }
    if (!plain) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!shown) return false;
      event.preventDefault();
      moved(event.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (event.key !== "Enter" && event.key !== "Tab") return false;
    if (pending !== null) {
      event.preventDefault();
      return true;
    }
    if (!current.answered) {
      const asked = event.key;
      pending = {
        state: view.state,
        key: asked,
        cancel: later(keyWaitsFor, () => {
          pending = null;
          if (asked === "Enter") host.enter();
        }),
      };
      event.preventDefault();
      return true;
    }
    const row = current.rows[current.active];
    if (row === undefined) return false;
    event.preventDefault();
    pick(row);
    return true;
  };

  const destroy = () => {
    interrupt();
    cancelPending();
    list.destroy();
  };

  return { refresh, key, destroy };
};
