import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  allOf,
  deviceFile,
  openDrafts,
  png,
  s1,
  s2,
  textOf,
  typed,
  type Window,
} from "../../../test/drafts.ts";

const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
const fable = { provider: "acme", model: "fable", effort: "high" };

const taken = ({ drafts }: Window) =>
  drafts.discarded.pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([all]) => all),
  );

describe("the draft of a session pico does not have", () => {
  it.effect(
    "starts with the model last chosen on this device for this pico, in this window or the last, and is there from the start, also in the next window",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        const blank = { session: s1, start: { workspace, model: null }, text: "" };
        expect(yield* first.drafts.begin(s1, workspace)).toMatchObject(blank);
        expect(yield* allOf(first)).toMatchObject([blank]);
        yield* first.drafts.chose(fable);
        expect((yield* first.drafts.begin(s2, workspace)).start?.model).toStrictEqual(fable);
        yield* first.stored;
        yield* first.close;
        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toMatchObject([blank, { start: { workspace, model: fable } }]);
        const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
        expect((yield* next.drafts.begin(s3, workspace)).start?.model).toStrictEqual(fable);
        const other = yield* openDrafts(file, "b/");
        expect((yield* other.drafts.begin(s3, workspace)).start?.model).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the device with its images when it is discarded, and is back as it was once restored, also in the database, with images that were stored and one that was not yet",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, stored, rows, images } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("why?"));
        yield* drafts.attach(s1, [png("a.png", "bytes of a")]);
        yield* stored;
        yield* drafts.attach(s1, [png("b.png", "bytes of b")]);
        yield* drafts.begin(s2, workspace);
        yield* drafts.update(s2, typed("later"));
        const before = yield* drafts.of(s1);
        yield* drafts.discard(s2);
        yield* drafts.discard(s1);
        expect(yield* allOf(window)).toStrictEqual([]);
        expect((yield* taken(window))?.map(({ session }) => session)).toStrictEqual([s2, s1]);
        yield* stored;
        expect([yield* rows, yield* images]).toStrictEqual([[], []]);

        yield* drafts.restore(s1);
        expect(yield* allOf(window)).toStrictEqual([before]);
        expect((yield* taken(window))?.map(({ session }) => session)).toStrictEqual([s2]);
        const contents = ["image/png: bytes of a", "image/png: bytes of b"];
        const read = (from: Window) =>
          Effect.forEach(before.images, (image) => textOf(from, s1, image));
        expect(yield* read(window)).toStrictEqual(contents);
        yield* stored;
        yield* window.close;
        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toStrictEqual([before]);
        expect(yield* read(next)).toStrictEqual(contents);
        expect(yield* taken(next)).toStrictEqual([]);
        yield* next.drafts.restore(s2);
        expect(yield* allOf(next)).toStrictEqual([before]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cannot come back when it was discarded blank, and one of a session pico has is not discarded",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, stored, rows } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("  "));
        yield* drafts.discard(s1);
        yield* drafts.update(s2, typed("hello"));
        yield* drafts.discard(s2);
        expect(yield* taken(window)).toStrictEqual([]);
        expect((yield* allOf(window))?.map(({ text }) => text)).toStrictEqual(["hello"]);
        yield* drafts.restore(s1);
        yield* stored;
        expect(yield* rows).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
