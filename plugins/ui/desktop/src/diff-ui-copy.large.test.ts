// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled, tabIn } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

// One hunk of 230 rows, which the diff draws in three chunks of at most a hundred rows: a removed
// and an added pair in the middle of the first chunk and another across the edge of the second.
const lines: ReadonlyArray<readonly [string, string]> = Array.from({ length: 230 }, (_, at) => {
  if (at === 98 || at === 99) return ["-", `export const old${at} = ${at};`] as const;
  if (at === 100 || at === 101) return ["+", `export const next${at} = ${at};`] as const;
  return [" ", `export const row${at} = ${at};`] as const;
});
const patch = `diff --git a/src/copy.ts b/src/copy.ts\nindex 1..2 100644\n--- a/src/copy.ts\n+++ b/src/copy.ts\n@@ -1,230 +1,230 @@\n${lines.map(([sign, text]) => `${sign}${text}`).join("\n")}\n`;
const expectedRows = (from: number, to: number) =>
  lines
    .slice(from, to + 1)
    .map(([sign, text]) => `${sign}${text}`)
    .join("\n");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("what a person copies from a drawn patch", (it) => {
  it.effect(
    "copies the signs and the text of the selected rows and no line numbers, after a scroll away and back, forward and backward and across two chunks, and takes in the page around the rows on select all as the text view does",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/copy.patch`, patch);
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([{ label: "copy.patch", path: `${data}/copy.patch` }]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        yield* promise(() => tabIn(window, 0, "me/files-demo/demo").click());
        yield* promise(() => page.getByRole("button", { name: "copy.patch", exact: true }).click());
        const region = page.getByRole("region", { name: "Diff of src/copy.ts" });
        yield* promise(() => region.waitFor());
        yield* settled(
          promise(() => region.getByTestId("diff-ui/row").locator("span span").count()),
          (count) => count > 0,
        );

        // A copy is taken in the copy event and not written to the clipboard, which is the
        // clipboard of the person who runs this test.
        yield* promise(() =>
          page.evaluate(() => {
            const w = window as unknown as { copied: Array<string> };
            w.copied = [];
            document.addEventListener("copy", (event) => {
              w.copied.push(getSelection()?.toString() ?? "");
              event.preventDefault();
            });
          }),
        );
        const rowTexts = lines.map(([sign, text]) => `${sign}${text}`);
        const copy = (forward: boolean, from: number, to: number) =>
          Effect.gen(function* () {
            yield* promise(() =>
              page.evaluate(
                (range) => {
                  const rows = [
                    ...(document
                      .querySelector(`[role=region][aria-label="${range.label}"]`)
                      ?.querySelectorAll('[data-testid="diff-ui/row"]') ?? []),
                  ];
                  const rowAt = (at: number) =>
                    rows.find((row) => row.textContent === range.texts[at]);
                  const edge = (row: Element | undefined, last: boolean) => {
                    if (row === undefined) throw new Error("no such row");
                    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
                    let found = walker.nextNode();
                    if (last) for (let node = found; node; node = walker.nextNode()) found = node;
                    if (found === null) throw new Error("a row with no text");
                    return found;
                  };
                  const first = edge(rowAt(range.from), false);
                  const last = edge(rowAt(range.to), true);
                  const length = last.textContent?.length ?? 0;
                  const selection = getSelection();
                  selection?.removeAllRanges();
                  if (range.forward) selection?.setBaseAndExtent(first, 0, last, length);
                  else selection?.setBaseAndExtent(last, length, first, 0);
                },
                { forward, from, to, texts: rowTexts, label: "Diff of src/copy.ts" },
              ),
            );
            yield* promise(() => page.keyboard.press("ControlOrMeta+c"));
            return yield* promise(() =>
              page.evaluate(() => (window as unknown as { copied: Array<string> }).copied.at(-1)),
            );
          });
        const scrollTo = (top: number) =>
          promise(() =>
            region.evaluate((box, top) => {
              let scroller: Element | null = box.querySelector('[data-testid="diff-ui/row"]');
              while (scroller && !["auto", "scroll"].includes(getComputedStyle(scroller).overflowY))
                scroller = scroller.parentElement;
              (scroller ?? document.documentElement).scrollTop = top;
            }, top),
          );
        const awayAndBack = Effect.gen(function* () {
          yield* scrollTo(1e6);
          yield* Effect.sleep("600 millis");
          yield* scrollTo(0);
          yield* Effect.sleep("600 millis");
        });
        const selected = promise(() => page.evaluate(() => getSelection()?.toString()));

        const first = expectedRows(98, 102);
        expect(yield* copy(true, 98, 102)).toBe(first);
        yield* awayAndBack;
        expect(yield* selected).toBe(first);
        expect(yield* copy(false, 98, 102)).toBe(first);
        yield* awayAndBack;
        expect(yield* selected).toBe(first);
        const crossing = expectedRows(95, 105);
        expect(yield* copy(true, 95, 105)).toBe(crossing);
        yield* awayAndBack;
        expect(yield* copy(false, 95, 105)).toBe(crossing);
        expect(crossing.split("\n")).toHaveLength(11);
        const probes = (rowOf: Locator) =>
          Effect.gen(function* () {
            yield* promise(() => page.evaluate(() => getSelection()?.removeAllRanges()));
            const row = rowOf;
            yield* promise(() => row.scrollIntoViewIfNeeded());
            const box = yield* promise(() => row.boundingBox());
            if (box === null) return yield* Effect.die("the row has no box");
            yield* promise(() => page.mouse.click(box.x + 80, box.y + box.height / 2));
            yield* promise(() => page.keyboard.press("ControlOrMeta+a"));
            const all = yield* selected;
            yield* promise(() => page.evaluate(() => getSelection()?.removeAllRanges()));
            yield* promise(() => page.mouse.move(box.x + 80, box.y + box.height / 2));
            yield* promise(() => page.mouse.down());
            yield* promise(() =>
              page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 4 }),
            );
            yield* promise(() => page.mouse.move(box.x + 140, 1400, { steps: 12 }));

            yield* promise(() => page.waitForTimeout(500));
            const dragged = yield* selected;
            yield* promise(() => page.mouse.up());
            return { all: all ?? "", dragged: dragged ?? "" };
          });
        const inDiff = yield* probes(
          region.getByTestId("diff-ui/row").filter({ hasText: "export const row3 = 3;" }),
        );
        yield* promise(() =>
          page
            .getByRole("radiogroup", { name: "Shown by" })
            .getByRole("radio", { name: "pico/files-ui" })
            .click(),
        );
        const textRow = page
          .getByTestId("files-ui/chunk")
          .filter({ hasText: "export const row3 = 3;", visible: true });
        yield* promise(() => textRow.waitFor());
        const inText = yield* probes(textRow);
        // Select all takes in the page around the rows in the text view of pico/files-ui as it does
        // in the diff, so it is the browser's and not the diff's; a drag in the diff keeps the signs
        // and the text and no line number.
        expect(inDiff.all).toContain(expectedRows(0, 0));
        expect(inDiff.all).toContain(expectedRows(229, 229));
        expect(inText.all).toContain("export const row229 = 229;");
        for (const { all } of [inDiff, inText]) expect(all).toContain("pico/files-ui");
        expect(inDiff.dragged).toContain(expectedRows(2, 2));
        expect(inDiff.dragged.split("\n").filter((line) => /^\d+$/u.test(line))).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
