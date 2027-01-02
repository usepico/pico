import { describe, expect, it } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Seq } from "@usepico/transcript/api";
import {
  closeEdit,
  type Draft,
  DraftImageId,
  DraftMessageState,
  draftTitle,
  isBlank,
  isEmpty,
  openEdit,
} from "@usepico/ui/client";

const message = (
  n: number,
  text: string,
  state: DraftMessageState = DraftMessageState.Sending(),
) => ({
  id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WV00${n}`),
  text,
  images: [],
  state,
});
const failed = DraftMessageState.Failed({ reason: "pico/server stopped" });
const image = { id: DraftImageId.make("a"), name: "a.png" };

describe("the title of a draft", () => {
  it("reads a picked mention as its label, in the field and in a message", () => {
    const chip = "run [@code-review](mention:pico/skills/skill?id=%2Fsrv%2Fskill.md) first";
    expect(draftTitle({ text: chip, images: [], messages: [] }).title).toBe(
      "run @code-review first",
    );
    expect(draftTitle({ text: "", images: [], messages: [message(1, chip)] }).title).toBe(
      "run @code-review first",
    );
  });

  it("is of its first message that has one or else of its field, and stays with a message that left while it was on its way", () => {
    const field = { text: "  later\nmore", images: [], messages: [] };
    expect(draftTitle({ text: " ", images: [], messages: [] }).title).toBeNull();
    expect(draftTitle(field).title).toBe("later");
    expect(draftTitle({ ...field, text: "", images: [image, image] }).title).toBe("2 images");

    const [first, second] = [message(1, "Add a dark mode"), message(2, "and a toggle")];
    const sending = draftTitle({
      ...field,
      messages: [message(3, " ", failed), first, second],
    });
    expect(sending.title).toBe("Add a dark mode");
    const left = draftTitle({ ...field, messages: [second] }, sending);
    expect(left.title).toBe("Add a dark mode");
    expect(draftTitle(field, left).title).toBe("Add a dark mode");

    const back = draftTitle({ ...field, messages: [{ ...first, state: failed }] }, sending);
    expect(back.title).toBe("Add a dark mode");
    expect(draftTitle(field, back).title).toBe("later");
  });
});

describe("the edits of a draft", () => {
  const draft: Draft = {
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
    start: null,
    text: "half a thought",
    images: [image],
    messages: [],
  };
  const b = { place: Seq.make(2), from: Seq.make(7), text: "B", images: [] };
  const a = { place: null, from: Seq.make(2), text: "A", images: [] };

  it("keeps the field as it is and holds each edit apart", () => {
    const both = openEdit(openEdit(draft, b), a);
    expect(both).toStrictEqual({ ...draft, edits: [b, a] });
  });

  it("keeps the edit already at a place, also when another version of the message is edited", () => {
    const typed = openEdit(draft, { ...b, text: "B typed over" });
    expect(openEdit(typed, { ...b, from: Seq.make(9), text: "B9" })).toBe(typed);
  });

  it("drops one edit and the edits key with the last, and changes nothing for a place without one", () => {
    const both = openEdit(openEdit(draft, b), a);
    expect(closeEdit(both, Seq.make(2))).toStrictEqual({
      ...draft,
      edits: [a],
    });
    expect(closeEdit(both, null)).toStrictEqual({ ...draft, edits: [b] });
    expect(closeEdit(closeEdit(both, Seq.make(2)), null)).toStrictEqual(draft);
    expect(closeEdit(draft, Seq.make(2))).toStrictEqual(draft);
  });

  it("is not empty or blank while it holds an edit, whatever the field says", () => {
    const empty = { ...draft, text: "", images: [] };
    expect(isEmpty(empty)).toBe(true);
    expect(isBlank(empty)).toBe(true);
    const editing = openEdit(empty, b);
    expect(isEmpty(editing)).toBe(false);
    expect(isBlank(editing)).toBe(false);
  });
});
