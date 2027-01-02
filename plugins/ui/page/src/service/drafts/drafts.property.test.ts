import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { ImageHash } from "@usepico/images/api";
import { Seq } from "@usepico/transcript/api";
import {
  closeEdit,
  type Draft,
  DraftImageId,
  DraftMessageState,
  imagesOfDraft,
  openEdit,
} from "@usepico/ui/client";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { allOf, deviceFile, openDrafts, png, reload, textOf } from "../../../test/drafts.ts";

const sessionAt = (index: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${index + 1}`);
const at = Schema.Literals([0, 0, 1]);
const Command = Schema.Union([
  Schema.TaggedStruct("Type", { at, text: Schema.Literals(["", "a", "hello"]) }),
  Schema.TaggedStruct("Attach", { at }),
  Schema.TaggedStruct("Attach", { at }),
  Schema.TaggedStruct("Attach", { at }),
  Schema.TaggedStruct("Submit", { at }),
  Schema.TaggedStruct("Fail", { at }),
  Schema.TaggedStruct("Drop", { at }),
  Schema.TaggedStruct("Edit", { at, place: Schema.NullOr(Schema.Literals([2, 6])) }),
  Schema.TaggedStruct("AttachEdit", { at, place: Schema.NullOr(Schema.Literals([2, 6])) }),
  Schema.TaggedStruct("CancelEdit", { at, place: Schema.NullOr(Schema.Literals([2, 6])) }),
  Schema.TaggedStruct("Begin", { at }),
  Schema.TaggedStruct("Discard", { at }),
  Schema.TaggedStruct("Restore", { at }),
  Schema.TaggedStruct("Move", { at }),
  Schema.TaggedStruct("Pause", { turns: Schema.Literals([1, 3, 10, 50]) }),
]);
const part = Schema.Array(Command).check(Schema.isMaxLength(8));
const commands = Schema.Tuple([part, part, part, part]);

const failed = DraftMessageState.Failed({ reason: "x" });
const sent = {
  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  hash: ImageHash.make("a".repeat(64)),
  mime: "image/png",
  width: 4,
  height: 3,
} as const;
// The images whose bytes the device keeps: an image the session already holds has none.
const imagesOf = (draft: Draft) => imagesOfDraft(draft).filter((image) => image.sent === undefined);
const byWhere = (all: ReadonlyArray<Draft> | undefined) =>
  (all ?? []).toSorted((a, b) => (a.session < b.session ? -1 : 1));
const sendingInterrupted = (draft: Draft): Draft => ({
  ...draft,
  messages: draft.messages.map((m) => ({
    ...m,
    state: m.state._tag === "Sending" ? DraftMessageState.Interrupted() : m.state,
  })),
});
const sameUnlessMoved = (moved: ReadonlySet<SessionId>) => (all: ReadonlyArray<Draft>) =>
  all
    .map((draft) =>
      JSON.stringify([
        moved.has(draft.session) ? "moved" : draft.session,
        draft.start,
        draft.text,
        draft.images.map((i) => i.id),
        (draft.edits ?? []).map((e) => [e.place, e.from, e.text, e.images.map((i) => i.id)]),
        draft.messages.map((m) => [
          m.id,
          m.text,
          m.images.map((i) => i.id),
          m.state._tag,
          m.state._tag === "Failed" ? m.state.reason : null,
        ]),
      ]),
    )
    .toSorted();

const play = (all: ReadonlyArray<typeof Command.Type>, ending: "close" | "reload") =>
  Effect.gen(function* () {
    const file = yield* deviceFile;
    const window = yield* openDrafts(file);
    const { drafts } = window;
    const moving: Array<{ fiber: Fiber.Fiber<unknown>; sessions: ReadonlyArray<SessionId> }> = [];
    const moved = new Set<SessionId>();
    let count = 0;
    for (const command of all) {
      if (command._tag === "Pause") {
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: command.turns }));
        continue;
      }
      const session = sessionAt(command.at);
      switch (command._tag) {
        case "Type":
          yield* drafts.update(session, (d) => ({ ...d, text: command.text }));
          break;
        case "Attach":
          count += 1;
          yield* drafts.attach(session, [png(`${count}.png`, `bytes ${count}`)]);
          // A page can lose an image whose bytes it has not read yet, so each read ends before the next command.
          yield* window.stored;
          break;
        case "Submit": {
          count += 1;
          const id = InputId.make(`01KDVDNAZ9GMVY4WD7SY5WV0${String(count).padStart(2, "0")}`);
          yield* drafts.update(session, (d) =>
            d.text === "" && d.images.length === 0
              ? d
              : {
                  ...d,
                  text: "",
                  images: [],
                  messages: [
                    ...d.messages,
                    { id, text: d.text, images: d.images, state: DraftMessageState.Sending() },
                  ],
                },
          );
          break;
        }
        case "Fail":
          yield* drafts.update(session, (d) => ({
            ...d,
            messages: d.messages.map((m) => ({ ...m, state: failed })),
          }));
          break;
        case "Drop":
          yield* drafts.update(session, (d) => ({ ...d, images: d.images.slice(1) }));
          break;
        case "Edit":
          yield* drafts.update(session, (d) =>
            openEdit(d, {
              place: command.place === null ? null : Seq.make(command.place),
              from: Seq.make(5),
              text: "edited",
              images: [{ id: DraftImageId.make("sent-5-0"), name: "Image 1", sent }],
            }),
          );
          break;
        case "AttachEdit": {
          const place = command.place === null ? null : Seq.make(command.place);
          yield* drafts.update(session, (d) =>
            openEdit(d, { place, from: Seq.make(5), text: "", images: [] }),
          );
          count += 1;
          yield* drafts.attach(session, [png(`${count}.png`, `bytes ${count}`)], { place });
          yield* window.stored;
          break;
        }
        case "CancelEdit":
          yield* drafts.update(session, (d) =>
            closeEdit(d, command.place === null ? null : Seq.make(command.place)),
          );
          break;
        case "Begin":
          yield* drafts.begin(session, null);
          break;
        case "Discard":
          yield* drafts.discard(session);
          break;
        case "Restore":
          yield* drafts.restore(session);
          break;
        case "Move": {
          const head = (yield* drafts.of(session)).session;
          const to = sessionAt(command.at + 3);
          if (head !== to) {
            moved.add(head).add(to);
            moving.push({
              fiber: yield* Effect.forkChild(drafts.move(head, to), { startImmediately: true }),
              sessions: [head, to],
            });
          }
          break;
        }
      }
    }
    if (ending === "close") {
      for (const { fiber } of moving) yield* Fiber.join(fiber);
      yield* window.written;
    }
    const before = byWhere(yield* allOf(window)).map(sendingInterrupted);
    if (ending === "close") yield* window.close;
    else yield* reload(window, file);
    const next = yield* openDrafts(file);
    const after = byWhere(yield* allOf(next));
    if (ending === "close") expect(after).toStrictEqual(before);
    else expect(sameUnlessMoved(moved)(after)).toStrictEqual(sameUnlessMoved(moved)(before));
    for (const draft of after)
      for (const image of imagesOf(draft))
        expect(yield* textOf(next, draft.session, image)).toBe(
          `image/png: bytes ${image.name.replace(".png", "")}`,
        );
    expect(yield* next.images, "stored images").toStrictEqual(
      after.flatMap((d) => imagesOf(d).map((i) => i.id)).toSorted(),
    );
    return true;
  }).pipe(Effect.scoped);

describe("the drafts of a window", () => {
  it.effect.prop(
    "are what the next window finds after the window closed",
    [commands],
    withRerunHint(([parts]) => play(parts.flat(), "close")),
    property({ runs: 60, dailyRuns: 1_000, size: 30 }),
  );
  it.effect.prop(
    "are what the next window finds after a reload with writes under way",
    [commands],
    withRerunHint(([parts]) => play(parts.flat(), "reload")),
    property({ runs: 60, dailyRuns: 1_000, size: 30 }),
  );
});
