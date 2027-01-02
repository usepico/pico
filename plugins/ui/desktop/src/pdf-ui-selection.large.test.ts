import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { line, link, pdfWith } from "../test/pdf-ui-samples.ts";
import { pdfWindow } from "../test/pdf-ui-window.ts";
import { FirstParty } from "../test/pico.ts";
import { promise } from "../test/window-tabs.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the text of a PDF under the mouse and the finger", (it) => {
  it.effect(
    "selects a line to its end when the mouse goes on past it, to the side, below it and out of the window, a short last line that the mouse never was on, and a line that it comes to from the space before it",
    () =>
      Effect.gen(function* () {
        const [above, title, short] = [
          "Harbor Tides:",
          "A Report on the Outer Gate",
          "By the sill",
        ];
        const { page, open, drawn, sheet } = yield* pdfWindow({
          "title.pdf": pdfWith([
            { draws: line(above, 130, 400) + line(title, 80, 370) + line(short, 80, 340) },
          ]),
        });
        yield* open("title.pdf");
        yield* drawn("title.pdf", 1);
        const boxOf = (words: string) =>
          promise(async () => {
            const box = await sheet("title.pdf", 1)
              .getByText(words, { exact: true })
              .boundingBox({ timeout: 30_000 });
            if (box === null) throw new Error(`${words} has no box`);
            return { ...box, right: box.x + box.width, middle: box.y + box.height / 2 };
          });
        const first = yield* boxOf(above);
        const second = yield* boxOf(title);
        const last = yield* boxOf(short);
        const selected = (from: readonly [number, number], to: readonly [number, number]) =>
          promise(async () => {
            await page.mouse.click(second.x + 5, last.y + 200);
            await page.mouse.move(...from);
            await page.mouse.down();
            await page.mouse.move(...to, { steps: 4 });
            await page.mouse.up();
            return page.evaluate(() => getSelection()?.toString());
          });
        const start = [second.x + 1, second.middle] as const;
        const end = [second.right - 1, second.middle] as const;
        const outside = (yield* promise(() => page.evaluate(() => innerWidth))) + 50;
        for (const x of [second.right + 5, second.right + 50, outside])
          expect(yield* selected(start, [x, second.middle])).toBe(title);
        expect(yield* selected(end, [second.x - 20, second.middle])).toBe(title);
        expect(
          yield* selected([first.x + 1, first.middle], [second.right + 50, second.middle]),
        ).toBe(`${above}\n${title}`);
        expect(
          yield* selected([second.x - 20, second.middle], [second.right + 20, second.middle]),
        ).toBe(title);
        expect(yield* selected(start, [last.right + 60, last.middle])).toBe(`${title}\n${short}`);
        expect(
          yield* selected([last.x + 1, last.middle], [last.right + 20, last.middle + 100]),
        ).toBe(short);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "has the handle of a selection that a finger drags past a line stand at the end of that line, and before it at its start",
    () =>
      Effect.gen(function* () {
        const title = "A Report on the Outer Gate";
        const { page, open, drawn, sheet } = yield* pdfWindow({
          "title.pdf": pdfWith([
            {
              draws: line("Harbor Tides:", 130, 400) + line(title, 80, 370) + line("Body", 80, 300),
            },
          ]),
        });
        yield* promise(async () => {
          const session = await page.context().newCDPSession(page);
          await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
        });
        yield* open("title.pdf");
        yield* drawn("title.pdf", 1);
        const words = sheet("title.pdf", 1).getByText(title, { exact: true });
        // A browser moves the end whose handle is dragged to the place in the document that it finds under the finger.
        const dragged = (handle: "start" | "end", by: ReadonlyArray<readonly [number, number]>) =>
          promise(() =>
            words.evaluate(
              async (span, { handle, by }) => {
                const selection = getSelection();
                const text = span.firstChild;
                if (selection === null || text === null) throw new Error("no text");
                const frames = async () => {
                  for (let at = 0; at < 3; at++) await new Promise(requestAnimationFrame);
                };
                // "Report"
                selection.setBaseAndExtent(text, 2, text, 8);
                await frames();
                const box = span.getBoundingClientRect();
                for (const [across, down] of by) {
                  const found = document.caretRangeFromPoint(
                    handle === "end" ? box.right + across : box.left - across,
                    box.top + box.height / 2 + down,
                  );
                  if (found === null) throw new Error("no place");
                  const range = selection.getRangeAt(0).cloneRange();
                  if (handle === "end") range.setEnd(found.startContainer, found.startOffset);
                  else range.setStart(found.startContainer, found.startOffset);
                  selection.setBaseAndExtent(
                    range.startContainer,
                    range.startOffset,
                    range.endContainer,
                    range.endOffset,
                  );
                  await frames();
                }
                return selection.toString();
              },
              { handle, by },
            ),
          );
        const inside = [-30, 0] as const;
        for (const past of [
          [5, 0],
          [60, 0],
          [5, 30],
        ] as const) {
          expect(yield* dragged("end", [inside, past])).toBe("Report on the Outer Gate");
        }
        expect(
          yield* dragged("start", [
            [-5, 0],
            [20, 0],
          ]),
        ).toBe("A Report");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "follows the link under the text that a finger taps, once, and leaves the text to a finger that stays or that finds a selection",
    () =>
      Effect.gen(function* () {
        const words = "The project page";
        // Two parts of text, whose second one has the link.
        const many = Array.from({ length: 600 }, (_, at) => line(`w${at}`, 20, 480, 2)).join("");
        const { page, open, drawn, sheet, window } = yield* pdfWindow({
          "log.pdf": pdfWith([
            {
              draws: many + line(words, 40, 300),
              notes: [link("40 295 200 320", "/A << /S /URI /URI (https://example.com/log) >>")],
            },
          ]),
        });
        const session = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() => session.send("Emulation.setTouchEmulationEnabled", { enabled: true }));
        yield* open("log.pdf");
        yield* drawn("log.pdf", 1);
        const text = sheet("log.pdf", 1).getByText(words, { exact: true });
        yield* promise(() => text.waitFor());
        const box = yield* promise(() => text.boundingBox());
        if (box === null) throw new Error("the words have no box");
        const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const tap = (held: number) =>
          Effect.gen(function* () {
            yield* promise(() =>
              session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }),
            );
            yield* Effect.sleep(held);
            // Safari has ended a selection by the time the finger goes up.
            yield* promise(() => page.evaluate(() => getSelection()?.removeAllRanges()));
            yield* promise(() =>
              session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
            );
            yield* Effect.sleep("1 second");
            return yield* window.opened;
          });
        expect(yield* tap(60)).toStrictEqual(["https://example.com/log"]);
        expect(yield* tap(900)).toStrictEqual([]);
        // Safari on a phone gives no click for some taps.
        yield* promise(() =>
          page.evaluate(() =>
            addEventListener(
              "click",
              (event) => {
                if (event.isTrusted) event.stopImmediatePropagation();
              },
              true,
            ),
          ),
        );
        expect(yield* tap(60)).toStrictEqual(["https://example.com/log"]);
        yield* promise(() => text.evaluate((each) => getSelection()?.selectAllChildren(each)));
        expect(yield* tap(60)).toStrictEqual([]);
        // A browser selects what it finds under the finger.
        expect(
          yield* promise(() =>
            page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, at),
          ),
        ).toBe(words);
      }).pipe(Effect.scoped),
    300_000,
  );
});
