import * as Context from "effect/Context";
import type * as Scope from "effect/Scope";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import { type InputId } from "@usepico/loop/api";
import { lineOf, type Place, treeOf } from "@usepico/rewind/api";
import { type Entry, Seq, type SessionId } from "@usepico/transcript/api";
import { type Draft, type DraftEdit, type DraftMessage } from "./drafts.ts";
import type { EntriesFailed } from "./entries.ts";

// What a window shows of a session: the conversation, a version of a message that the conversation left
// out, named by the message, or the slot of the edit or unsent message that starts from a message.
export const View = UiSchema.TaggedEnum({
  Conversation: {},
  Version: { input: Seq },
  Edit: { from: Seq },
});
export type View = typeof View.Type;

export type Mark = "running" | "unsent";

// Where the focus goes back to when the element that had it is gone: the Edit button of a message, or the arrow
// of the pager at a place.
export type Heir =
  | { readonly _tag: "Edit"; readonly seq: Seq }
  | { readonly _tag: "Arrow"; readonly place: Place; readonly side: "previous" | "next" };

// n of m at a place, and where each arrow goes. A mark tells what lies in the direction of an arrow.
export interface Pager {
  readonly place: Place;
  readonly at: number;
  readonly of: number;
  // Whether the slot shown is one the session does not hold yet: an edit or a message that was not sent.
  readonly draft: boolean;
  // Whether a message sent from this place is on its way, and the place takes no edit until it arrives.
  readonly sending: boolean;
  readonly previous: View | null;
  readonly next: View | null;
  readonly marks: { readonly previous?: Mark; readonly next?: Mark };
}

// The user row of from carries the slot: the edit that is open, or the message that the send did not
// bring into the session.
export interface Slot {
  readonly from: Seq;
  readonly place: Place;
  readonly holds:
    | { readonly _tag: "Editing" }
    | { readonly _tag: "Unsent"; readonly message: DraftMessage };
}

// The entries one window shows, and what the window needs to draw and send from them.
export interface Line {
  // The entries the rows are made from. With a slot, the entry of slot.from comes last.
  readonly entries: ReadonlyArray<Entry>;
  // Whether the line is the conversation the model reads.
  readonly live: boolean;
  readonly slot: Slot | null;
  // The entry a send from the bottom field goes on after, null while the line is the conversation.
  readonly after: Seq | null;
  // The version, counted at the first place where the line leaves the conversation, that a send from the
  // bottom field continues.
  readonly version: number | null;
  // A pager for each message on the line whose place has more than one slot.
  readonly pagers: ReadonlyMap<Seq, Pager>;
  // Where leaving the slot goes: the conversation when a version at the slot's place is on it, else the
  // version the slot started from.
  readonly back: View;
  // The pager that closes a conversation whose last message was taken back and not replaced.
  readonly tail: Pager | null;
  // What takes the focus back when the element that had it is gone: the Edit button of the message whose edit was
  // just left with Discard or Escape, or the arrow of the pager that was just pressed.
  readonly heir: Heir | null;
  // What a screen reader is told about the turn that just happened, null for a line that no turn made: the
  // version on screen at the place of the turn, in a node that stays where the pager's own is replaced.
  readonly announcement: string | null;
}

// The seq a pager asks for by to get line.tail, the pager at the end of the conversation, which has no message.
export const tailSeq = Seq.make(0);

export const pagerOf = (line: Line, input: Seq): Pager | undefined =>
  input === tailSeq ? (line.tail ?? undefined) : line.pagers.get(input);

// The view that shows the entry seq when the conversation does not: the version of the nearest message
// before it whose line holds it, or null when the conversation holds it or no version does.
export const viewHolding = (entries: ReadonlyArray<Entry>, seq: Seq): View | null => {
  if (lineOf(entries).some((entry) => entry.seq === seq)) return null;
  const tree = treeOf(entries);
  const messages = entries.filter(
    (entry) => tree.place(entry.seq) !== undefined && entry.seq <= seq,
  );
  for (const { seq: input } of messages.toReversed()) {
    const place = tree.place(input);
    const end =
      place === undefined ? undefined : tree.versions(place).find((v) => v.input === input)?.end;
    if (end !== undefined && lineOf(entries, end).some((entry) => entry.seq === seq))
      return View.Version({ input });
  }
  return null;
};

// The view of a window, and the message it last sent from a version that it waits to see recorded.
export interface Window {
  readonly view: View;
  readonly sent: InputId | null;
  readonly heir: Heir | null;
  // Whether the window was just turned, until the entries or the draft change.
  readonly announce: boolean;
}

export const conversationWindow: Window = {
  view: View.Conversation(),
  sent: null,
  heir: null,
  announce: false,
};

// What of a draft the line depends on: the keys typed in an edit are none of it.
export interface Held {
  readonly edits: ReadonlyArray<Pick<DraftEdit, "place" | "from">>;
  readonly unsent: ReadonlyArray<DraftMessage>;
}

export const heldOf = ({ edits = [], messages }: Draft): Held => ({
  edits: edits.map(({ place, from }) => ({ place, from })),
  unsent: messages.filter(({ continues }) => continues?.at !== undefined),
});

interface SlotOf {
  readonly view: View;
  // Which of the slots this is: the message of a version, or what is not a message yet.
  readonly input: Seq | "draft" | "empty";
}

type Shown = Omit<Line, "heir" | "announcement">;

const isRun = (entry: Entry) => entry.kind === "run-start" || entry.kind === "run-end";

export const lineFor = (
  entries: ReadonlyArray<Entry>,
  held: Held,
  { view, sent, heir, announce }: Window,
): Line => {
  const tree = treeOf(entries);
  const conversation = lineOf(entries);
  const onConversation = new Set(conversation.map(({ seq }) => seq));
  const recorded = new Set(
    entries.flatMap(({ kind, key }) => (kind === "input" && key ? [key] : [])),
  );
  const unsent = held.unsent.filter(({ id }) => !recorded.has(id));
  const unsentAt = (place: Place) => unsent.find(({ continues }) => continues?.at?.place === place);
  const editAt = (place: Place) => held.edits.find((edit) => edit.place === place);
  const open = entries.findLast(isRun)?.kind === "run-start";

  const slotView = (input: Seq): View =>
    onConversation.has(input) ? View.Conversation() : View.Version({ input });
  const slotsOf = (place: Place): ReadonlyArray<SlotOf> => {
    const versions = tree
      .versions(place)
      .map(({ input }): SlotOf => ({ input, view: slotView(input) }));
    const message = unsentAt(place);
    if (message?.continues?.at !== undefined)
      return [
        ...versions,
        {
          input: "draft",
          view: View.Edit({ from: message.continues.at.from }),
        },
      ];
    const edit = editAt(place);
    if (edit !== undefined)
      return [...versions, { input: "draft", view: View.Edit({ from: edit.from }) }];
    return tree.tip === place && versions.length > 0
      ? [...versions, { input: "empty", view: View.Conversation() }]
      : versions;
  };

  const pagerAmong = (
    place: Place,
    slots: ReadonlyArray<SlotOf>,
    at: number,
    offConversation: boolean,
  ): Pager | null => {
    if (slots.length < 2) return null;
    const mark = (range: ReadonlyArray<SlotOf>): Mark | undefined =>
      range.some(({ input }) => input === "draft")
        ? "unsent"
        : open && offConversation && range.some(({ view }) => view._tag === "Conversation")
          ? "running"
          : undefined;
    const before = mark(slots.slice(0, at));
    const after = mark(slots.slice(at + 1));
    return {
      place,
      at: at + 1,
      of: slots.length,
      draft: slots[at]?.input === "draft",
      sending: unsentAt(place)?.state._tag === "Sending",
      previous: slots[at - 1]?.view ?? null,
      next: slots[at + 1]?.view ?? null,
      marks: {
        ...(before && { previous: before }),
        ...(after && { next: after }),
      },
    };
  };

  const pagersOf = (line: ReadonlyArray<Entry>, draft?: Slot) => {
    const pagers = new Map<Seq, Pager>();
    for (const { seq } of line) {
      const place = tree.place(seq);
      if (place === undefined) continue;
      const slots = slotsOf(place);
      const at =
        draft !== undefined && draft.from === seq
          ? slots.findIndex(({ input }) => input === "draft")
          : slots.findIndex(({ input }) => input === seq);
      const pager = pagerAmong(place, slots, at, !onConversation.has(seq) || draft?.from === seq);
      if (pager !== null) pagers.set(seq, pager);
    }
    return pagers;
  };

  const slotLine = (slot: Slot): Shown => {
    const from = entries.find(({ seq }) => seq === slot.from);
    const before = tree.before(slot.from);
    const base = before === undefined ? [] : lineOf(entries, before);
    const shown = from === undefined ? base : [...base, from];
    return {
      entries: shown,
      live: false,
      slot,
      after: before ?? null,
      version: null,
      back: tree.versions(slot.place).some(({ input }) => onConversation.has(input))
        ? View.Conversation()
        : View.Version({ input: slot.from }),
      pagers: pagersOf(shown, slot),
      tail: null,
    };
  };

  const slotOf = (place: Place): Slot | null => {
    const message = unsentAt(place);
    if (message?.continues?.at !== undefined)
      return {
        from: message.continues.at.from,
        place,
        holds: { _tag: "Unsent", message },
      };
    const edit = editAt(place);
    return edit === undefined ? null : { from: edit.from, place, holds: { _tag: "Editing" } };
  };

  const conversationLine = (): Shown => {
    const tail = tree.versions(tree.tip).length > 0 ? slotsOf(tree.tip) : [];
    const slot = tail.length === 0 ? null : slotOf(tree.tip);
    if (slot !== null) return slotLine(slot);
    return {
      entries: conversation,
      live: true,
      slot: null,
      after: null,
      version: null,
      back: View.Conversation(),
      pagers: pagersOf(conversation),
      tail: pagerAmong(tree.tip, tail, tail.length - 1, false),
    };
  };

  const versionLine = (input: Seq): Shown | null => {
    const place = tree.place(input);
    if (place === undefined || onConversation.has(input)) return null;
    const end = tree.versions(place).find((version) => version.input === input)?.end;
    if (end === undefined) return null;
    const shown = lineOf(entries, end);
    const off = shown.find(({ seq }) => tree.place(seq) !== undefined && !onConversation.has(seq));
    const offPlace = off === undefined ? undefined : tree.place(off.seq);
    const version =
      off === undefined || offPlace === undefined
        ? null
        : tree.versions(offPlace).findIndex((each) => each.input === off.seq) + 1;
    return {
      entries: shown,
      live: false,
      slot: null,
      after: end,
      version,
      back: View.Conversation(),
      pagers: pagersOf(shown),
      tail: null,
    };
  };

  const shown = (): Shown => {
    if (sent !== null && recorded.has(sent)) return conversationLine();
    if (view._tag === "Version") return versionLine(view.input) ?? conversationLine();
    if (view._tag === "Edit") {
      const place = tree.place(view.from);
      if (place === undefined) return conversationLine();
      const slot = slotOf(place);
      return slot !== null ? slotLine(slot) : (versionLine(view.from) ?? conversationLine());
    }
    return conversationLine();
  };
  const line = shown();
  const placed = (): Place | undefined => {
    if (heir?._tag === "Arrow") return heir.place;
    const seq =
      heir?._tag === "Edit"
        ? heir.seq
        : view._tag === "Version"
          ? view.input
          : view._tag === "Edit"
            ? view.from
            : undefined;
    return seq === undefined ? undefined : tree.place(seq);
  };
  const place = announce ? placed() : undefined;
  const pager =
    place === undefined
      ? undefined
      : line.tail?.place === place
        ? line.tail
        : [...line.pagers.values()].find((each) => each.place === place);
  return {
    ...line,
    heir,
    announcement: pager === undefined ? null : announcementOf(pager),
  };
};

// What is said of the version a pager shows.
const announcementOf = ({ at, of, draft }: Pager) =>
  `Version ${at} of ${of}${draft ? ", not sent" : ""}`;

// The window's view of each session, and the line it shows: cut from the session's entries before any
// row is made from them. Everything that reads a session reads this one line.
export class Lines extends Context.Service<
  Lines,
  {
    // The line now and after every change of the entries, of the draft's edits or unsent messages, or of
    // the view. The keys typed in an edit change none of them.
    readonly of: (session: SessionId) => Stream.Stream<Line, EntriesFailed>;
    // The line on screen at this moment: the last one of.* gave, or the conversation of a session no
    // reader has loaded, which has no line to continue.
    readonly now: (session: SessionId) => Effect.Effect<Line>;
    // Has the window keep shownLines of the registry up to date until the scope ends, in the task of each
    // change of the line, and at once. A plugin whose components read lineAtom attaches the registry they read in.
    readonly attach: (
      registry: AtomRegistry.AtomRegistry,
    ) => Effect.Effect<void, never, Scope.Scope>;
    // Every entry this window holds of the session, none until a reader has loaded it.
    readonly entries: (session: SessionId) => Effect.Effect<ReadonlyArray<Entry>>;
    // The entry directly before the message from in the entries this window holds of the session, or
    // undefined when it holds no such message or nothing precedes it.
    readonly before: (session: SessionId, from: Seq) => Effect.Effect<Seq | undefined>;
    // Turns this window to the version that holds the entry seq when the line it shows does not, so that a
    // link or a search hit that names it finds its row. It waits until the entries this window holds of the
    // session hold the seq, for as long as it runs: the caller interrupts it. Does nothing when the line holds
    // the seq or no version does. Gives true when it turned the window, false when it did not.
    readonly reveal: (session: SessionId, seq: Seq) => Effect.Effect<boolean>;
    // Changes what this window shows of the session, and nothing else: nothing is written, no run stops,
    // and other windows keep their view. heir names what the focus goes back to if the element that has it goes.
    readonly turn: (session: SessionId, view: View, heir?: Heir) => Effect.Effect<void>;
    // Says this window sent the message id from a version, so the conversation shows once its input is held.
    readonly sent: (session: SessionId, id: InputId) => Effect.Effect<void>;
  }
>()("pico/ui/Lines") {}
