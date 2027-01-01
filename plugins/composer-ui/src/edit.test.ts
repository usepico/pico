// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { ImageHash } from "@usepico/images/api";
import {
  click,
  fieldText,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { Seq } from "@usepico/transcript/api";
import { DraftImageId, Drafts, startEdit } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { attached, daemonDouble, objectUrls, openWindow, unsent } from "../test/composer.ts";

const s1 = sessionId(1);
const b = Seq.make(7);
const picture = {
  session: s1,
  hash: ImageHash.make("b".repeat(64)),
  mime: "image/png",
  width: 40,
  height: 30,
} as const;

const editing = (held: { text: string; images?: boolean; away?: boolean }) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    yield* daemon.setAway(held.away === true);
    const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
    const { show } = yield* openWindow(daemon, undefined, Layer.succeed(Drafts, drafts));
    const window = yield* show(s1);
    typeInto(window.field, "half a thought");
    yield* settled(() => fieldText(window.field) === "half a thought");
    yield* drafts.update(s1, (draft) =>
      startEdit(draft, {
        input: b,
        text: held.text,
        images:
          held.images === true
            ? [{ id: DraftImageId.make("sent-7-0"), name: "Image 1", sent: picture }]
            : [],
      }),
    );
    yield* settled(() => fieldText(window.field) === held.text);
    return { daemon, drafts, ...window };
  });

describe("sending an edited message", () => {
  it.effect(
    "takes the edited input back and then sends the new message, and the field gets back what it held before the edit",
    () =>
      Effect.gen(function* () {
        const { daemon, drafts, field } = yield* editing({ text: "B" });
        typeInto(field, "B2");
        yield* settled(() => fieldText(field) === "B2");
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.calls).toStrictEqual([
          "pico/transcript/read",
          "pico/rewind-ui/take-back",
          "pico/loop/send",
        ]);
        expect(daemon.takenBack).toStrictEqual([
          { session: s1, id: daemon.sent[0]?.id, after: b - 1 },
        ]);
        expect(daemon.sent).toMatchObject([{ session: s1, text: "B2" }]);
        yield* settled(() => fieldText(field) === "half a thought");
        expect((yield* drafts.of(s1)).edit).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends no message while the take-back fails, shows it as unsent, and Retry takes back and sends once with the same id",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editing({ text: "B" });
        yield* daemon.answerTakeBackNext({ _tag: "Offline", reason: "lost the connection" });
        typeInto(field, "B2");
        yield* settled(() => fieldText(field) === "B2");
        pressEnter(field, {});
        yield* settled(() => unsent(element).length === 1);
        expect(daemon.sent).toStrictEqual([]);
        click(element, '[aria-label="Unsent message"] button:first-of-type');
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.calls).toStrictEqual([
          "pico/transcript/read",
          "pico/rewind-ui/take-back",
          "pico/transcript/read",
          "pico/rewind-ui/take-back",
          "pico/loop/send",
        ]);
        expect(daemon.takenBack).toStrictEqual([
          { session: s1, id: daemon.sent[0]?.id, after: b - 1 },
          { session: s1, id: daemon.sent[0]?.id, after: b - 1 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows a message that is no longer in the session as unsent, and sends nothing", () =>
    Effect.gen(function* () {
      const { daemon, element, field } = yield* editing({ text: "B" });
      yield* daemon.answerTakeBackNext({ _tag: "NotAPlace" });
      typeInto(field, "B2");
      yield* settled(() => fieldText(field) === "B2");
      pressEnter(field, {});
      yield* settled(() => unsent(element).length === 1);
      expect(unsent(element)[0]?.lines.join(" ")).toContain("no longer in the session");
      expect(daemon.sent).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an edit of a seq past the session's end as unsent, takes nothing back and sends nothing",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editing({ text: "B" });
        yield* daemon.endSessionAt(b - 3);
        typeInto(field, "B2");
        yield* settled(() => fieldText(field) === "B2");
        pressEnter(field, {});
        yield* settled(() => unsent(element).length === 1);
        expect(unsent(element)[0]?.lines.join(" ")).toContain("no longer in the session");
        expect(daemon.takenBack).toStrictEqual([]);
        expect(daemon.sent).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the image the session already holds by its reference, with no upload, and shows it in the field",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editing({ text: "B", images: true });
        yield* settled(() => attached(element).length === 1);
        expect(attached(element)).toStrictEqual(["Image 1"]);
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent[0]?.images).toStrictEqual([picture]);
        expect(daemon.added).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the image the session already holds from what pico/images/read answers, and keeps asking each second while pico is away",
    () =>
      Effect.gen(function* () {
        yield* objectUrls;
        const { daemon, element } = yield* editing({ text: "B", images: true, away: true });
        const thumbnail = () => element.querySelector('[aria-label="Attached images"] img');
        yield* settled(() => daemon.read.length === 1);
        expect(daemon.read).toHaveLength(1);
        yield* TestClock.adjust("1 second");
        yield* settled(() => daemon.read.length === 2);
        expect(daemon.read).toHaveLength(2);
        expect(thumbnail()?.getAttribute("src")).toBeNull();
        yield* daemon.setAway(false);
        yield* settled(() => (thumbnail()?.getAttribute("src") ?? null) !== null);
        expect(thumbnail()?.getAttribute("src") ?? "").toMatch(/^blob:/u);
        expect(daemon.read.at(-1)).toStrictEqual({ session: s1, hash: picture.hash });
      }).pipe(Effect.scoped),
  );

  it.effect("sends a message that is not an edit with no take-back", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { show } = yield* openWindow(daemon);
      const { field } = yield* show(s1);
      typeInto(field, "plain");
      yield* settled(() => fieldText(field) === "plain");
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length === 1);
      expect(daemon.calls).toStrictEqual(["pico/loop/send"]);
    }).pipe(Effect.scoped),
  );
});
