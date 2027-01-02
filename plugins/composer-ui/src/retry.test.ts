import { describe, expect, it } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import { retry } from "@usepico/composer-ui/testing";
import { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft, DraftMessage } from "@usepico/ui/client";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const message = (id: string, state: DraftMessage["state"], continues = true): DraftMessage => ({
  id: InputId.make(id),
  text: id,
  images: [],
  ...(continues ? { continues: { after: Seq.make(4) } } : {}),
  state,
});
const draftOf = (...messages: ReadonlyArray<DraftMessage>): Draft => ({
  session,
  start: null,
  text: "",
  images: [],
  messages,
});

describe("retry", () => {
  it("sends a failed message again, and leaves it alone while another message that takes the conversation back is on its way", () => {
    const failed = message("01KDVDNAZ9GMVY4WD7SY5WW0F1", { _tag: "Failed", reason: "offline" });
    const sending = message("01KDVDNAZ9GMVY4WD7SY5WW0S1", { _tag: "Sending" });
    const [again] = retry(draftOf(failed), failed.id);
    expect(again?.id).toBe(failed.id);
    const busy = draftOf(failed, sending);
    expect(retry(busy, failed.id)).toStrictEqual([undefined, busy]);
    // A message that takes nothing back does not wait for the one on its way.
    const plain = message(
      "01KDVDNAZ9GMVY4WD7SY5WW0P1",
      { _tag: "Failed", reason: "offline" },
      false,
    );
    expect(retry(draftOf(plain, sending), plain.id)[0]?.id).toBe(plain.id);
  });
});
