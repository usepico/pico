import { describe, expect, it } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Seq } from "@usepico/transcript/api";
import {
  cancelEdit,
  type Draft,
  DraftImageId,
  DraftMessageState,
  draftTitle,
  isBlank,
  isEmpty,
  startEdit,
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
    const sending = draftTitle({ ...field, messages: [message(3, " ", failed), first, second] });
    expect(sending.title).toBe("Add a dark mode");
    const left = draftTitle({ ...field, messages: [second] }, sending);
    expect(left.title).toBe("Add a dark mode");
    expect(draftTitle(field, left).title).toBe("Add a dark mode");

    const back = draftTitle({ ...field, messages: [{ ...first, state: failed }] }, sending);
    expect(back.title).toBe("Add a dark mode");
    expect(draftTitle(field, back).title).toBe("later");
  });
});

describe("editing an earlier message in the field", () => {
  const draft: Draft = {
    session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
    start: null,
    text: "half a thought",
    images: [image],
    messages: [],
  };
  const b = { input: Seq.make(7), text: "B", images: [] };

  it("puts the message in the field and keeps what the field held", () => {
    expect(startEdit(draft, b)).toStrictEqual({
      ...draft,
      text: "B",
      images: [],
      edit: { input: 7, before: { text: "half a thought", images: [image] } },
    });
  });

  it("keeps the first thing the field held when another message is edited, and changes nothing for the same one", () => {
    const editing = startEdit(draft, b);
    const typed = { ...editing, text: "B typed over" };
    expect(startEdit(typed, b)).toBe(typed);
    const c = startEdit(typed, { input: Seq.make(9), text: "C", images: [] });
    expect(c.edit).toStrictEqual({
      input: 9,
      before: { text: "half a thought", images: [image] },
    });
    expect(c.text).toBe("C");
  });

  it("puts back what the field held when the edit is cancelled, and changes nothing without an edit", () => {
    expect(cancelEdit(startEdit(draft, b))).toStrictEqual(draft);
    expect(cancelEdit(draft)).toBe(draft);
  });

  it("is not empty or blank while it holds an edit, whatever the field says", () => {
    const empty = { ...draft, text: "", images: [] };
    expect(isEmpty(empty)).toBe(true);
    expect(isBlank(empty)).toBe(true);
    const editing = startEdit(empty, b);
    const cleared = { ...editing, text: "" };
    expect(isEmpty(cleared)).toBe(false);
    expect(isBlank(cleared)).toBe(false);
  });
});
