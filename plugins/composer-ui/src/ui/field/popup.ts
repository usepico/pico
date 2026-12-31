import * as Cause from "effect/Cause";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { closeHistory } from "prosemirror-history";
import { Selection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { SessionId } from "@usepico/transcript/api";
import type { Opened, PopupService, Row } from "../../key.ts";
import { type Display, isChoice, makeList } from "./popup-list.ts";
import { isRange, rowsOf } from "./popup-answers.ts";
import { type Current, type Handler, type Key, pluginOf, sameRange } from "./popup-state.ts";
import { offsetAt, posAt, sliceOf, textOf } from "./text.ts";

const staleFor = "200 millis";
const keyWaitsFor = "1 second";

// The popup over the message field. It lives beside ProseMirror's view because a key must be decided in the task of
// its keydown, from the text the field holds then and the rows that answered its range.
export const makePopup = (host: {
  readonly view: EditorView;
  readonly handlers: () => ReadonlyArray<Handler>;
  readonly skipped: WeakSet<PopupService>;
  readonly session: () => SessionId;
  readonly run: (effect: Effect.Effect<void>) => Fiber.Fiber<void>;
  readonly enter: () => void;
}) => {
  const { view } = host;
  const list = makeList(view, (row) => pick(row));

  let current: Current | null = null;
  let fiber: Fiber.Fiber<void> | null = null;
  let dismissed: {
    readonly type: string;
    readonly session: SessionId;
    pos: number;
  } | null = null;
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
    if (host.skipped.has(handler.service)) return;
    host.skipped.add(handler.service);
    const plugin = pluginOf(handler.type);
    host.run(
      Effect.logWarning(`${plugin}: ${handler.type} is skipped, ${why}`).pipe(
        Effect.annotateLogs({ plugin }),
      ),
    );
    if (current?.handler === handler) close();
  };

  // Skips the popup of the range on the screen and looks again at once, so that the next popup answers it. A key that
  // waited keeps the time it has left for that popup, and goes to the page when none is left.
  const drop = (handler: Handler, why: string) => {
    const held = pending;
    pending = null;
    skip(handler, why);
    pending = held;
    if (current !== null) return;
    refresh();
    if (current === null && pending !== null) {
      const { key: asked } = pending;
      cancelPending();
      if (asked === "Enter") host.enter();
    }
  };

  const wait = (asked: "Enter" | "Tab") => {
    pending = {
      state: view.state,
      key: asked,
      cancel: later(keyWaitsFor, () => {
        pending = null;
        if (asked === "Enter") host.enter();
      }),
    };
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

  // Takes the key that waited for an answer on to the rows that are there now, or to the page.
  const handOn = (asked: "Enter" | "Tab" | null) => {
    if (asked === null) return;
    if (current === null) {
      if (asked === "Enter") host.enter();
      return;
    }
    if (!current.answered) {
      wait(asked);
      return;
    }
    const chosen = current.rows[current.active];
    if (chosen !== undefined) pick(chosen);
    else if (asked === "Enter") host.enter();
  };

  const answer = (mine: Current, answered: unknown) => {
    if (current !== mine) return;
    const rows = rowsOf(answered);
    if (rows === undefined) {
      drop(
        mine.handler,
        "its rows are not { id, label, detail?, group?, text?, marks? }, with marks inside the label, in order and apart",
      );
      return;
    }
    const was = mine.answered ? mine.rows[mine.active]?.id : undefined;
    mine.rows = rows;
    mine.answered = true;
    stopWaiting?.();
    stopWaiting = null;
    const kept = was === undefined ? -1 : rows.findIndex((row) => row.id === was && isChoice(row));
    mine.active = kept === -1 ? rows.findIndex(isChoice) : kept;
    const asked = pending?.key ?? null;
    cancelPending();
    draw();
    handOn(asked);
  };

  const start = (next: Current) => {
    interrupt();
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
            if (current === mine) drop(mine.handler, Cause.pretty(cause));
          }),
        ),
      ),
    );
  };

  // The first popup in the list whose `open` answers a range, skipping one that throws or answers a bad range.
  const found = (text: string, caret: number) => {
    for (const handler of host.handlers()) {
      if (host.skipped.has(handler.service)) continue;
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
      if (current !== null) close();
      return;
    }
    if (
      dismissed !== null &&
      dismissed.type === next.handler.type &&
      dismissed.session === host.session() &&
      dismissed.pos === posAt(content, next.opened.from)
    ) {
      if (current !== null) close();
      return;
    }
    if (
      current !== null &&
      current.handler === next.handler &&
      current.session === host.session() &&
      sameRange(current.opened, next.opened)
    ) {
      draw();
      return;
    }
    const earlier = current !== null && current.handler === next.handler ? current.rows : [];
    start({
      ...next,
      session: host.session(),
      rows: earlier,
      answered: false,
      waited: false,
      active: -1,
    });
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
      if (current.answered && !shown) return false;
      dismissed = {
        type: current.handler.type,
        session: current.session,
        pos: posAt(view.state.doc, current.opened.from),
      };
      // With nothing on the screen yet, Escape closes the @ the list is on its way for and the page gets the key too.
      if (shown) event.preventDefault();
      close();
      return shown;
    }
    if (!plain) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!shown || !current.rows.some(isChoice)) return false;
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
      wait(event.key);
      event.preventDefault();
      return true;
    }
    const row = current.rows[current.active];
    if (row === undefined) return false;
    event.preventDefault();
    pick(row);
    return true;
  };

  // Run before `refresh` for each change of the document: the range a user closed with Escape stays closed while
  // its @ is in the text, wherever the changes around it move it.
  const mapped = (tr: Transaction) => {
    if (dismissed !== null && tr.docChanged) dismissed.pos = tr.mapping.map(dismissed.pos, 1);
  };

  const destroy = () => {
    interrupt();
    cancelPending();
    list.destroy();
  };

  return { refresh, mapped, key, destroy };
};
