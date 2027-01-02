import { describe, expect, it } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import { type Entry, Seq } from "@usepico/transcript/api";
import { type DraftMessage, DraftMessageState, pagerOf, View } from "@usepico/ui/client";
import { conversationWindow, type Held, lineFor, viewHolding } from "@usepico/ui/testing";

const entry = (seq: number, kind: string, data: unknown = {}, key?: string) =>
  ({
    seq: Seq.make(seq),
    kind,
    data,
    ...(key === undefined ? {} : { key }),
  }) as unknown as Entry;
const said = (seq: number, id: string) => entry(seq, "input", { from: "test/ui", text: id }, id);
const rewinds = (seq: number, after: number) => entry(seq, "rewind", { after });
const seqs = (entries: ReadonlyArray<Entry>) => entries.map(({ seq }) => seq);

// A (2), B (4), a rewind before B, B2 (7), and a rewind before B2 with C (10) on version 1 of B.
const log = [
  entry(1, "model"),
  said(2, "A"),
  entry(3, "run-end"),
  said(4, "B"),
  entry(5, "run-end"),
  rewinds(6, 3),
  said(7, "B2"),
  entry(8, "run-end"),
];
const sentId = "01KDVDNAZ9GMVY4WD7SY5WV00D";
const none: Held = { edits: [], unsent: [] };

const unsent = (from: number, place: number | null): DraftMessage => ({
  id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV009"),
  text: "B3",
  images: [],
  state: DraftMessageState.Sending(),
  continues: {
    after: Seq.make(3),
    at: {
      place: place === null ? null : Seq.make(place),
      from: Seq.make(from),
    },
  },
});

describe("the line a window shows", () => {
  it("is the conversation, with the pager of a message that has a second version", () => {
    const line = lineFor(log, none, conversationWindow);
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3, 7, 8]);
    expect(line).toMatchObject({
      live: true,
      slot: null,
      after: null,
      version: null,
      tail: null,
    });
    expect(pagerOf(line, Seq.make(7))).toStrictEqual({
      place: Seq.make(2),
      at: 2,
      of: 2,
      draft: false,
      sending: false,
      previous: View.Version({ input: Seq.make(4) }),
      next: null,
      marks: {},
    });
  });

  it("turns to version 1 without writing anything, and continues it from its end", () => {
    const line = lineFor(log, none, {
      view: View.Version({ input: Seq.make(4) }),
      sent: null,
      heir: null,
      announce: false,
    });
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3, 4, 5]);
    expect(line).toMatchObject({ live: false, after: 5, version: 1 });
    expect(pagerOf(line, Seq.make(4))).toMatchObject({
      at: 1,
      of: 2,
      next: View.Conversation(),
    });
  });

  it("marks the arrow toward the conversation running while its run is open", () => {
    const running = [...log.slice(0, -1), entry(8, "run-start")];
    const line = lineFor(running, none, {
      view: View.Version({ input: Seq.make(4) }),
      sent: null,
      heir: null,
      announce: false,
    });
    expect(pagerOf(line, Seq.make(4))?.marks).toStrictEqual({
      next: "running",
    });
  });

  it("shows the conversation for a version that is on it", () => {
    const line = lineFor(log, none, {
      view: View.Version({ input: Seq.make(7) }),
      sent: null,
      heir: null,
      announce: false,
    });
    expect(line.live).toBe(true);
  });

  it("puts an edit last on the line before its message and counts it as a slot", () => {
    const held: Held = {
      edits: [{ place: Seq.make(2), from: Seq.make(7) }],
      unsent: [],
    };
    const line = lineFor(log, held, {
      view: View.Edit({ from: Seq.make(7) }),
      sent: null,
      heir: null,
      announce: false,
    });
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3, 7]);
    expect(line.slot).toMatchObject({ from: 7, holds: { _tag: "Editing" } });
    expect(pagerOf(line, Seq.make(7))).toMatchObject({
      at: 3,
      of: 3,
      previous: View.Conversation(),
    });
    const conversation = lineFor(log, held, conversationWindow);
    expect(pagerOf(conversation, Seq.make(7))).toMatchObject({
      of: 3,
      marks: { next: "unsent" },
    });
  });

  it("returns to the edit at a place when another version of the message is edited", () => {
    const held: Held = {
      edits: [{ place: Seq.make(2), from: Seq.make(7) }],
      unsent: [],
    };
    const line = lineFor(log, held, {
      view: View.Edit({ from: Seq.make(4) }),
      sent: null,
      heir: null,
      announce: false,
    });
    expect(line.slot?.from).toBe(7);
  });

  it("closes a conversation whose message was taken back with a pager of its own", () => {
    const taken = [...log.slice(0, 5), rewinds(6, 3)];
    const line = lineFor(taken, none, conversationWindow);
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3]);
    expect(line.tail).toMatchObject({
      at: 2,
      of: 2,
      previous: View.Version({ input: Seq.make(4) }),
    });
  });

  it("shows the slot of an unsent message at the end of a conversation whose send was lost, and its pager counts it", () => {
    const taken = [...log.slice(0, 5), rewinds(6, 3)];
    const held: Held = { edits: [], unsent: [unsent(4, 2)] };
    const line = lineFor(taken, held, conversationWindow);
    expect(line.slot).toMatchObject({ from: 4, holds: { _tag: "Unsent" } });
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3, 4]);
  });

  it("shows the slot of an edit at the end of a conversation whose message was taken back, so the pager counts only slots on screen", () => {
    const taken = [...log.slice(0, 5), rewinds(6, 3)];
    const held: Held = { edits: [{ place: Seq.make(2), from: Seq.make(4) }], unsent: [] };
    const line = lineFor(taken, held, conversationWindow);
    expect(line.slot).toMatchObject({ from: 4, holds: { _tag: "Editing" } });
    expect(seqs(line.entries)).toStrictEqual([1, 2, 3, 4]);
    expect(pagerOf(line, Seq.make(4))).toMatchObject({ at: 2, of: 2, draft: true });
  });

  it("goes back to the conversation once the window holds the input that was sent", () => {
    const sent = [...log, said(10, sentId)];
    const line = lineFor(sent, none, {
      view: View.Version({ input: Seq.make(4) }),
      sent: InputId.make(sentId),
      heir: null,
      announce: false,
    });
    expect(line.live).toBe(true);
    const waiting = lineFor(log, none, {
      view: View.Version({ input: Seq.make(4) }),
      sent: InputId.make(sentId),
      heir: null,
      announce: false,
    });
    expect(waiting.live).toBe(false);
  });

  it("treats a seq that is no message as the conversation", () => {
    expect(
      lineFor(log, none, {
        view: View.Version({ input: Seq.make(3) }),
        sent: null,
        heir: null,
        announce: false,
      }).live,
    ).toBe(true);
    expect(
      lineFor(log, none, {
        view: View.Edit({ from: Seq.make(99) }),
        sent: null,
        heir: null,
        announce: false,
      }).live,
    ).toBe(true);
  });

  it("finds the view that holds an entry: a version for one the conversation left out, the conversation for one it holds", () => {
    expect(viewHolding(log, Seq.make(5))).toStrictEqual(View.Version({ input: Seq.make(4) }));
    expect(viewHolding(log, Seq.make(4))).toStrictEqual(View.Version({ input: Seq.make(4) }));
    expect(viewHolding(log, Seq.make(8))).toStrictEqual(View.Conversation());
    expect(viewHolding(log, Seq.make(99))).toBeNull();
  });
});
