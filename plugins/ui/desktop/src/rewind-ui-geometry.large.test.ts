// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { type Frame, framesOf } from "../test/geometry.ts";
import { conversationOf, openSession, RewindHarbor, userRow } from "../test/rewind-home.ts";
import { editFieldOf } from "../test/edit-versions.ts";
import { typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { boxOf } from "../test/palette-home.ts";

const filler = (n: number) => `filler${n} ${"lorem ipsum dolor ".repeat(24)}`;
const fillers = [1, 2, 3, 4, 5].map(filler);
const thousand = `${"word ".repeat(200)}end`.slice(0, 1000);

interface Case {
  readonly name: string;
  readonly before: ReadonlyArray<string>;
  readonly b: string;
  readonly c: string;
  // Scrolls the conversation so that the message stands in the middle of the view.
  readonly middle?: boolean;
}

const cases: ReadonlyArray<Case> = [
  { name: "a conversation that scrolls, at its end", before: fillers, b: "Bee", c: "Cee" },
  {
    name: "a conversation scrolled to its middle",
    before: fillers,
    b: "Bee",
    c: "Cee",
    middle: true,
  },
  { name: "a conversation shorter than the view", before: ["Ay"], b: "Bee", c: "Cee" },
  { name: "a message of one letter", before: fillers, b: "q", c: "Cee" },
  { name: "a message of 1,000 letters", before: fillers, b: thousand, c: "Cee" },
];

const nearIn = (frames: ReadonlyArray<Frame>) => (a: number, b: number, what: string) => {
  const at = Number(/frame (\d+)/u.exec(what)?.[1] ?? 0);
  const around = JSON.stringify(frames.slice(Math.max(0, at - 2), at + 2));
  expect(Math.abs(a - b), `${what} ${around}`).toBeLessThan(1.5);
};

// A box that the page had, or a failure of the test.
const placed = <A>(found: Effect.Effect<A | null>) =>
  Effect.flatMap(found, (box) =>
    box === null ? Effect.die("the element was not on the page") : Effect.succeed(box),
  );

type Box = { readonly left: number; readonly right: number; readonly top: number };

// The text box stands where it stood before the press in every frame.
const stays = (frames: ReadonlyArray<Frame>, stood: Box, step: string) => {
  const near = nearIn(frames);
  expect(frames.length, step).toBeGreaterThan(20);
  for (const [n, { text }] of frames.entries()) {
    if (text === null) continue;
    near(text.left, stood.left, `${step}: left in frame ${n}`);
    near(text.right, stood.right, `${step}: right in frame ${n}`);
    near(text.top, stood.top, `${step}: top in frame ${n}`);
  }
};

// The page turns: the text keeps its top and ends with its right edge where it was, it slides in once, and only one
// pager shows. The arrow that was pressed stays under the pointer.
const turns = (
  frames: ReadonlyArray<Frame>,
  stood: Box,
  arrow: NonNullable<Frame["arrow"]>,
  step: string,
) => {
  const near = nearIn(frames);
  expect(frames.length, step).toBeGreaterThan(20);
  for (const [n, frame] of frames.entries()) {
    if (frame.text !== null) near(frame.text.top, stood.top, `${step}: top in frame ${n}`);
    if (frame.arrow !== null) {
      near(frame.arrow.left, arrow.left, `${step}: arrow left in frame ${n}`);
      near(frame.arrow.top, arrow.top, `${step}: arrow top in frame ${n}`);
    }
    expect(frame.marks, `${step}: pagers in frame ${n}`).toBeLessThanOrEqual(1);
    if (frame.ghost !== null) {
      expect(
        frame.ghost.width,
        `${step}: the copy of the text in frame ${n} is stretched`,
      ).toBeLessThan(stood.right - stood.left + 1.5);
      near(
        frame.ghost.slack,
        0,
        `${step}: the copy of the text in frame ${n} is not at the right edge`,
      );
    }
  }
  const last = frames.at(-1)?.text;
  near(last?.right ?? 0, stood.right, `${step}: right edge at the end`);
  const kind = frames.at(-1)?.text?.kind;
  const texts = frames.flatMap(({ text }) =>
    text === null || text.kind !== kind ? [] : [text.left],
  );
  const end = texts.at(-1) ?? 0;
  const arrived = texts.findIndex((left) => Math.abs(left - end) < 1.5);
  // Once the text has stood at its end place it does not go back to the side it slides in from.
  for (const left of texts.slice(arrived))
    near(left, end, `${step}: the text stood in place and then slid in`);
};

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("where things stand in every frame of an edit and of a turn", (it) => {
  for (const [one, round] of cases.flatMap((each) =>
    Array.from({ length: Number(process.env.GEOMETRY_ROUNDS ?? 1) }, (_, n) => [each, n] as const),
  ))
    it.effect(
      `keeps the text and the pager where they are: ${one.name}${round === 0 ? "" : ` (round ${round + 1})`}`,
      () =>
        Effect.gen(function* () {
          const { window, turn, session } = yield* RewindHarbor.start();
          const { page } = window;
          for (const text of [...one.before, one.b, one.c]) yield* turn(text);
          yield* openSession(window, session);
          const conversation = conversationOf(window);
          yield* settled(
            promise(() => conversation.getByTestId("conversation-ui/row").count()),
            (count) => count >= (one.before.length + 2) * 2,
            "30 seconds",
          );
          const index = one.before.length;
          const message = userRow(conversation, one.b.slice(0, 40));
          if (one.middle)
            yield* promise(() =>
              message.evaluate((row) =>
                row.scrollIntoView({ block: "center", behavior: "instant" }),
              ),
            );
          yield* promise(() => page.waitForTimeout(500));
          const position = () =>
            promise(() =>
              page.evaluate((index) => {
                const row = document.querySelectorAll(
                  '[data-testid="conversation-ui/row"][data-type$="/user"]',
                )[index];
                const box = row
                  ?.querySelector(
                    '[data-testid="composer-ui/edit-form"],[data-testid="conversation-ui/user-bubble"]',
                  )
                  ?.getBoundingClientRect();
                return box === undefined
                  ? null
                  : { left: box.left, right: box.right, top: box.top };
              }, index),
            );
          const arrowAt = (id: string) =>
            promise(() =>
              page.getByTestId(id).evaluateAll((all) => {
                const box = all
                  .find((one) => one.getBoundingClientRect().width > 0)
                  ?.getBoundingClientRect();
                return box === undefined ? null : { left: box.left, top: box.top };
              }),
            );

          // Edit.
          yield* promise(() => message.hover());
          // A person reaches the button first: the window scrolls it into view before the press.
          yield* promise(() => message.getByTestId("rewind-ui/edit").scrollIntoViewIfNeeded());
          yield* promise(() => page.waitForTimeout(300));
          const stood = yield* placed(position());
          const edit = yield* framesOf(
            window,
            index,
            null,
            promise(async () => {
              await message.getByTestId("rewind-ui/edit").click();
              await editFieldOf(window).waitFor();
            }),
          );
          stays(edit, stood, "Edit");
          const [mark] = edit.filter(({ marks }) => marks > 0);
          expect(mark, "the pager shows").toBeDefined();

          // Back to version 1 of the message, and forward to the edit again.
          const previous = yield* placed(arrowAt("rewind-ui/previous"));
          const back = yield* framesOf(
            window,
            index,
            "rewind-ui/previous",
            promise(() => page.getByTestId("rewind-ui/previous").click()),
          );
          turns(back, stood, previous, "previous");
          const next = yield* placed(arrowAt("rewind-ui/next"));
          const onward = yield* framesOf(
            window,
            index,
            "rewind-ui/next",
            promise(() => page.getByTestId("rewind-ui/next").click()),
          );
          turns(onward, stood, next, "next");
          yield* promise(() => editFieldOf(window).waitFor());

          // Discard.
          const discard = yield* framesOf(
            window,
            index,
            null,
            promise(() => page.getByTestId("composer-ui/edit-discard").click()),
          );
          stays(discard, stood, "Discard");

          // Edit once more, and leave it with Escape.
          yield* promise(() => message.hover());
          yield* promise(() => message.getByTestId("rewind-ui/edit").scrollIntoViewIfNeeded());
          yield* promise(() => page.waitForTimeout(300));
          const again = yield* placed(position());
          yield* promise(() => message.getByTestId("rewind-ui/edit").click());
          yield* promise(() => editFieldOf(window).waitFor());
          yield* promise(() => page.waitForTimeout(1200));
          const escape = yield* framesOf(
            window,
            index,
            null,
            promise(() => page.keyboard.press("Escape")),
          );
          stays(escape, again, "Escape");
        }).pipe(Effect.scoped),
      400_000,
    );

  it.effect(
    "brings the caret of an edit into view by the least scroll when the end of a long message is below the view",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        for (const text of [...fillers.slice(0, 2), thousand]) yield* turn(text);
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* settled(
          promise(() => conversation.getByTestId("conversation-ui/row").count()),
          (count) => count >= 6,
          "30 seconds",
        );
        const message = userRow(conversation, thousand.slice(0, 40));
        // The message is taller than the view: its top stands 20 px under the top of the view, its end below the view.
        yield* promise(() =>
          page.evaluate(() => {
            const scroller = document.querySelector<HTMLElement>('[aria-label="Conversation"]');
            const rows = document.querySelectorAll(
              '[data-testid="conversation-ui/row"][data-type$="/user"]',
            );
            const last = rows[rows.length - 1];
            if (scroller === null || last === undefined) return;
            scroller.scrollBy({
              top: last.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 20,
              behavior: "instant",
            });
          }),
        );
        yield* promise(() => page.waitForTimeout(500));
        const measure = () =>
          promise(() =>
            page.evaluate(() => {
              const scroller = document.querySelector('[aria-label="Conversation"]');
              const view = scroller?.getBoundingClientRect();
              const bubble = [
                ...document.querySelectorAll(
                  '[data-testid="conversation-ui/user-bubble"],[data-testid="composer-ui/edit-form"]',
                ),
              ].at(-1);
              const box = bubble?.getBoundingClientRect();
              const selection = getSelection();
              const caret =
                selection !== null && selection.rangeCount > 0 && selection.isCollapsed
                  ? selection.getRangeAt(0).getClientRects()[0]
                  : undefined;
              return {
                view: { top: view?.top ?? 0, bottom: view?.bottom ?? 0 },
                text: { top: box?.top ?? 0, bottom: box?.bottom ?? 0 },
                caret: caret === undefined ? null : { top: caret.top, bottom: caret.bottom },
              };
            }),
          );
        const before = yield* measure();
        expect(before.text.bottom).toBeGreaterThan(before.view.bottom);
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* typeInBox(window, "Edit last");
        yield* promise(() =>
          boxOf(window).getByRole("option").filter({ hasText: "Edit last message" }).click(),
        );
        yield* promise(() => editFieldOf(window).waitFor());
        yield* promise(() => page.waitForTimeout(1200));
        const after = yield* measure();
        expect(message).toBeDefined();
        expect(after.caret).not.toBeNull();
        expect(after.caret?.bottom ?? Infinity).toBeLessThanOrEqual(after.view.bottom + 1);
        expect(after.caret?.top ?? -Infinity).toBeGreaterThanOrEqual(after.view.top - 1);
        // The text moved up by no more than the end of the message stood under the view, and a line.
        const needed = Math.max(0, before.text.bottom - after.view.bottom);
        expect(before.text.top - after.text.top).toBeLessThanOrEqual(needed + 30);
      }).pipe(Effect.scoped),
    400_000,
  );
});
