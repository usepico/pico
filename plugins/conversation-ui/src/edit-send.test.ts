// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { pressEnter, reached, settled, typeInto } from "@usepico/composer-ui/testing";
import { ImageHash } from "@usepico/images/api";
import { rewindUi } from "@usepico/rewind-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { daemonDouble, entry, reply, said, show } from "../test/conversation.ts";

const done = () => entry(s1, "run-end", { _tag: "Done" });
const answer = (text: string) => [
  entry(s1, "run-start", {}),
  reply(0, [{ type: "text", text }]),
  done(),
];
const picture = {
  session: s1,
  hash: ImageHash.make("b".repeat(64)),
  mime: "image/png",
  width: 40,
  height: 30,
} as const;

type Clickable = { click: () => void };

// A, then B, each answered, with B's edit open and B2 typed in it.
const editingB = (images = false) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const first = [said("A"), ...answer("a")];
    const b = images
      ? entry(
          s1,
          "input",
          { from: "pico/server", text: "B", images: [picture] },
          "01KDVDNAZ9GMVY4WD7SY5WW0B1",
        )
      : said("B");
    yield* daemon.commit([...first, b, ...answer("b")]);
    const { element } = yield* show(daemon, s1, [rewindUi]);
    yield* reached(() => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 2);
    (element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as Clickable).click();
    yield* reached(() => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null);
    const field = element.querySelector('[data-testid="composer-ui/edit-field"]') as never;
    typeInto(field, "B2");
    yield* settled(() => false);
    return { daemon, element, field, before: first.at(-1)?.seq };
  });

const pasteFile = (field: never, file: File) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files: [file], getData: () => "" } });
  (field as { dispatchEvent: (event: Event) => boolean }).dispatchEvent(event);
};

const alerts = (element: {
  readonly querySelectorAll: (
    selector: string,
  ) => Iterable<{ readonly textContent: string | null }>;
}) => [...element.querySelectorAll('[role="alert"] p')].map(({ textContent }) => textContent);

describe("sending an edited message", () => {
  it.effect(
    "shows what an edit refused under that edit only, and not under the field at the bottom",
    () =>
      Effect.gen(function* () {
        const { element, field } = yield* editingB();
        pasteFile(field, new File(["x"], "x.pdf", { type: "application/pdf" }));
        const slot = () =>
          element.querySelector('[data-testid="composer-ui/slot"]') ?? {
            querySelectorAll: () => [],
          };
        yield* reached(() => alerts(slot()).length === 1);
        expect(alerts(slot())).toStrictEqual([
          "x.pdf is not a supported image type. Attach PNG, JPEG, GIF or WebP images.",
        ]);
        (
          element.querySelector('[data-testid="composer-ui/edit-discard"]') as never as Clickable
        ).click();
        yield* reached(() => element.querySelector('[data-testid="composer-ui/slot"]') === null);
        expect(alerts(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("takes the entry before the edited message back and then sends the new message", () =>
    Effect.gen(function* () {
      const { daemon, field, before } = yield* editingB();
      pressEnter(field, {});
      yield* reached(() => daemon.sent.length === 1);
      expect(daemon.calls.filter((name) => /take-back|\/send$/u.test(name))).toStrictEqual([
        "pico/rewind-ui/take-back",
        "pico/loop/send",
      ]);
      expect(daemon.takenBack).toStrictEqual([
        { session: s1, id: daemon.sent[0]?.id, after: before },
      ]);
      expect(daemon.sent).toMatchObject([{ session: s1, text: "B2" }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends no message while the take-back fails, shows the edit as unsent in its place, and Retry takes back and sends once with the same id",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editingB();
        yield* daemon.answerTakeBackNext({ _tag: "Offline", reason: "lost the connection" });
        pressEnter(field, {});
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
        );
        expect(daemon.sent).toStrictEqual([]);
        (
          element.querySelector('[data-testid="composer-ui/unsent-retry"]') as never as Clickable
        ).click();
        yield* reached(() => daemon.sent.length === 1);
        expect(daemon.takenBack).toHaveLength(2);
        expect(daemon.takenBack[0]).toStrictEqual(daemon.takenBack[1]);
        expect(daemon.takenBack[0]?.id).toBe(daemon.sent[0]?.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an edit whose place is no longer in the session as unsent, and sends nothing",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editingB();
        yield* daemon.answerTakeBackNext({ _tag: "NotAPlace" });
        pressEnter(field, {});
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
        );
        expect(element.querySelector("[data-slot]")?.textContent).toContain(
          "no longer in the session",
        );
        expect(daemon.sent).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the image the session already holds by its reference with no upload, and draws it from what pico/images/read answers",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editingB(true);
        yield* reached(
          () => element.querySelectorAll('[data-testid="composer-ui/edit-form"] img').length === 1,
        );
        yield* reached(() => daemon.read.length >= 1);
        expect(daemon.read.at(-1)).toStrictEqual({ session: s1, hash: picture.hash });
        pressEnter(field, {});
        yield* reached(() => daemon.sent.length === 1);
        expect(daemon.sent[0]?.images).toStrictEqual([picture]);
        expect(daemon.added).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes the image off an edit with its remove button, and sends the edit without it",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field } = yield* editingB(true);
        yield* reached(
          () => element.querySelectorAll('[data-testid="composer-ui/edit-form"] img').length === 1,
        );
        (
          element.querySelector(
            '[data-testid="composer-ui/edit-form"] button[aria-label^="Remove"]',
          ) as never as Clickable
        ).click();
        yield* reached(
          () => element.querySelectorAll('[data-testid="composer-ui/edit-form"] img').length === 0,
        );
        pressEnter(field, {});
        yield* reached(() => daemon.sent.length === 1);
        expect(daemon.sent[0]?.images ?? []).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
