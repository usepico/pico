import { describe, expect, it } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import { DraftImageId, DraftMessageState, draftTitle } from "@usepico/ui/client";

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
