import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ImageHash } from "@usepico/images/api";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
import { Drafts, Entries, Lines } from "@usepico/ui/client";
import { memoryDrafts, withLines } from "@usepico/ui/testing";
import { beginEdit, newestMessage } from "@usepico/rewind-ui/testing";

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const picture = {
  session: s1,
  hash: ImageHash.make("c".repeat(64)),
  mime: "image/png",
  width: 4,
  height: 3,
};

const at = (seq: number, kind: string, data: Schema.Json) =>
  Schema.decodeSync(Entry)({ seq, session: s1, at: 0, kind, key: null, data });
const input = (seq: number, data: Schema.Json) =>
  at(seq, "input", { from: "pico/server", ...(data as object) });

const held = [
  input(2, { text: "A" }),
  at(3, "model-result", { _tag: "Done" }),
  input(5, { text: "see [@skill](mention:pico/skills/skill?id=x)", images: [picture, picture] }),
  input(6, { text: "job report", notice: true, start: 3 }),
];

describe("beginning an edit from the entries the window holds", () => {
  it.effect(
    "puts the text with its mentions and the images in an edit at the message's place, each image by the reference the session holds, and keeps the field",
    () =>
      Effect.gen(function* () {
        const draft = yield* Effect.gen(function* () {
          const drafts = yield* Drafts;
          const begin = yield* beginEdit;
          yield* Stream.runHead((yield* Lines).of(s1));
          yield* drafts.update(s1, (d) => ({ ...d, text: "half a thought" }));
          yield* begin(s1, Seq.make(5));
          return yield* drafts.of(s1);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              memoryDrafts(),
              Layer.succeed(Entries, {
                of: () => Stream.make(held),
                latest: () => Stream.die("no latest"),
                load: () => Stream.die("no load"),
              }),
            ).pipe(withLines),
          ),
        );
        expect(draft.text).toBe("half a thought");
        expect(draft.edits).toStrictEqual([
          {
            place: 2,
            from: 5,
            text: "see [@skill](mention:pico/skills/skill?id=x)",
            images: [
              { id: "sent-5-0", name: "Image 1", sent: picture },
              { id: "sent-5-1", name: "Image 2", sent: picture },
            ],
          },
        ]);
      }),
  );
});

describe("beginning an edit of something that is no message of the user", () => {
  it.effect("changes nothing for a notice or a seq that holds no input", () =>
    Effect.gen(function* () {
      const drafts = yield* Drafts;
      const begin = yield* beginEdit;
      yield* Stream.runHead((yield* Lines).of(s1));
      yield* begin(s1, Seq.make(6));
      yield* begin(s1, Seq.make(3));
      yield* begin(s1, Seq.make(99));
      expect((yield* drafts.of(s1)).edits).toBeUndefined();
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          memoryDrafts(),
          Layer.succeed(Entries, {
            of: () => Stream.make(held),
            latest: () => Stream.die("no latest"),
            load: () => Stream.die("no load"),
          }),
        ).pipe(withLines),
      ),
    ),
  );
});

describe("the newest message of the user", () => {
  it("is the last input that is no notice, and none when every message was taken back", () => {
    expect(newestMessage(held)?.seq).toBe(5);
    expect(newestMessage([held[3] as Entry])).toBeUndefined();
    const rewind = at(7, "rewind", { after: 4 });
    expect(newestMessage([...held, rewind])?.seq).toBe(2);
    const everything = at(8, "rewind", { after: 1 });
    expect(newestMessage([...held, rewind, everything])).toBeUndefined();
    expect(newestMessage([...held, rewind, everything, at(9, "rewind", { after: 7 })])?.seq).toBe(
      2,
    );
    expect(newestMessage([])).toBeUndefined();
  });
});
