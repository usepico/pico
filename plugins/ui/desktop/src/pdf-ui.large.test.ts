import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, pixelOf } from "../test/electron.ts";
import { chinese, dense, line, link, numbered, pdfWith, scan } from "../test/pdf-ui-samples.ts";
import { pdfWindow } from "../test/pdf-ui-window.ts";
import { FirstParty } from "../test/pico.ts";
import { stillScroll } from "../test/layout-window.ts";
import { promise, settled } from "../test/window-tabs.ts";

const web = "https://example.com/tides?a=1#part";

const report = pdfWith([
  {
    draws:
      line("Harbor Tides: A Report", 40, 340) +
      line("The project page", 40, 300) +
      line("A letter", 40, 260) +
      line("A script", 40, 220) +
      line("A file", 40, 180) +
      line("The third sheet", 40, 140) +
      line("A call", 40, 100) +
      "BT /F3 20 Tf 400 340 Td (A) Tj ET\n",
    box: "0 0 800 400",
    notes: [
      link("40 295 200 320", `/A << /S /URI /URI (${web}) >>`),
      link("40 255 200 280", "/A << /S /URI /URI (mailto:mara@example.com) >>"),
      link("40 215 200 240", "/A << /S /URI /URI (javascript:alert\\(1\\)) >>"),
      link("40 175 200 200", "/A << /S /URI /URI (file:///etc/hosts) >>"),
      link("40 135 200 160", "/Dest [2 /XYZ 0 250 0]"),
      link("40 95 200 120", "/A << /S /URI /URI (tel:5550100) >>"),
    ],
  },
  { draws: line("Second sheet") },
  { draws: line("Third sheet") },
  { draws: line("A wide sheet", 40, 140), box: "0 0 800 200" },
]);

// Each link names the point 100 from the left and 420 from the bottom of a page of 400 by 600 points.
const turns = [0, 90, 180, 270];
const turned = pdfWith([
  {
    draws: turns.map((turn, at) => line(`Turned ${turn}`, 40, 400 - 50 * at)).join(""),
    notes: turns.map((_, at) =>
      link(`40 ${395 - 50 * at} 200 ${420 - 50 * at}`, `/Dest [${at + 1} /XYZ 100 420 0]`),
    ),
  },
  ...turns.map((turn) => ({
    draws: line("Harbor", 100, 420),
    box: "0 0 400 600",
    more: `/Rotate ${turn}`,
  })),
  { draws: line("Harbor", 40, 300, 40), more: "/UserUnit 2" },
  { draws: line("Harbor", 200, 20), box: "0 0 1600 60" },
  // HMHM from top to bottom.
  { draws: "BT /F4 20 Tf 200 300 Td <0048004D0048004D> Tj ET\n" },
  ...turns.map(() => ({ draws: "" })),
]);

const pictures = pdfWith([
  { draws: "q 200 0 0 200 20 280 cm /Jpx Do Q q 200 0 0 200 20 40 cm /Jbig Do Q\n" },
]);

const written = pdfWith([{ draws: chinese + line("Latin") }]);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("pico/pdf-ui in the desktop window", (it) => {
  it.effect(
    "shows the pages of a PDF under each other at the width of the file page, named and sharp, and scrolls them with the keys",
    () =>
      Effect.gen(function* () {
        const { page, open, view, sheet, drawn } = yield* pdfWindow(
          { "report.PDF": report },
          { args: ["--force-device-scale-factor=2"] },
        );
        yield* open("report.PDF");
        yield* drawn("report.PDF", 1);
        const sheets = view("report.PDF").getByTestId("pdf-ui/page");
        expect(
          yield* promise(() =>
            sheets.evaluateAll((all) => all.map((each) => [each.role, each.ariaLabel])),
          ),
        ).toStrictEqual([
          ["region", "Page 1 of 4"],
          ["region", "Page 2 of 4"],
          ["region", "Page 3 of 4"],
          ["region", "Page 4 of 4"],
        ]);
        const boxes = yield* promise(() =>
          sheets.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON())),
        );
        const width = yield* promise(() => view("report.PDF").evaluate((each) => each.clientWidth));
        expect(boxes.map((box) => box.width)).toStrictEqual(Array(4).fill(width - 24));
        expect(boxes.map((box) => Math.round((100 * box.height) / box.width))).toStrictEqual([
          50, 125, 125, 25,
        ]);
        for (const [at, box] of boxes.slice(1).entries())
          expect(box.top - (boxes[at]?.bottom ?? 0)).toBeCloseTo(12, 1);
        expect(
          yield* promise(() =>
            sheet("report.PDF", 1)
              .locator("canvas")
              .evaluate((canvas: HTMLCanvasElement) => canvas.width),
          ),
        ).toBe(2 * (width - 24));
        yield* promise(() => page.emulateMedia({ colorScheme: "dark" }));
        const corner = boxes[0] ?? { x: 0, y: 0 };
        expect(
          pixelOf(
            yield* promise(() =>
              page.screenshot({
                clip: { x: corner.x + 20, y: corner.y + 20, width: 1, height: 1 },
                scale: "css",
              }),
            ),
          ),
        ).toStrictEqual([255, 255, 255]);

        const top = promise(() => view("report.PDF").evaluate((each) => each.scrollTop));
        yield* promise(() => view("report.PDF").focus());
        for (const [key, moved] of [
          ["ArrowDown", (at: number) => at > 0],
          ["PageDown", (at: number) => at > 300],
          ["End", (at: number) => at > 1000],
          ["Home", (at: number) => at === 0],
        ] as const) {
          yield* promise(() => page.keyboard.press(key));
          yield* settled(top, moved);
          // Chromium drops a key that comes while it still scrolls for the one before.
          yield* stillScroll(view("report.PDF"));
        }
        yield* promise(() => page.keyboard.press("End"));
        yield* drawn("report.PDF", 4);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "copies exactly the text that was dragged over, also on a link, opens a web or mail link outside the window and a link to a page there, and no other link",
    () =>
      Effect.gen(function* () {
        const { page, open, view, sheet, drawn, window } = yield* pdfWindow({
          "report.pdf": report,
        });
        yield* open("report.pdf");
        yield* drawn("report.pdf", 1);
        const text = (words: string) => sheet("report.pdf", 1).getByText(words, { exact: true });
        const boxOf = (words: string) =>
          promise(async () => {
            const box = await text(words).boundingBox();
            if (box === null) throw new Error(`${words} has no box`);
            return box;
          });
        const copied = promise(() =>
          page.evaluate(() => {
            const data = new DataTransfer();
            getSelection()?.anchorNode?.parentElement?.dispatchEvent(
              new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }),
            );
            return data.getData("text/plain");
          }),
        );
        for (const [words, plain] of [
          ["Harbor Tides: A Report", "Harbor Tides: A Report"],
          ["The project page", "The project page"],
          ["\uFB01", "fi"],
        ] as const) {
          const box = yield* boxOf(words);
          const middle = box.y + box.height / 2;
          yield* promise(async () => {
            await page.mouse.move(box.x + 1, middle);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width - 1, middle, { steps: 8 });
            await page.mouse.up();
          });
          expect(yield* copied).toBe(plain);
        }
        expect(yield* window.opened).toStrictEqual([]);

        const address = page.url();
        const click = (words: string) =>
          Effect.gen(function* () {
            const box = yield* boxOf(words);
            yield* promise(() => page.mouse.click(box.x + 8, box.y + box.height / 2));
          });
        yield* click("Harbor Tides: A Report");
        for (const words of ["The project page", "A letter", "A script", "A file", "A call"])
          yield* click(words);
        const opened: Array<string> = [];
        yield* settled(
          Effect.map(window.opened, (more) => opened.push(...more)),
          (count) => count >= 2,
        );
        yield* Effect.sleep("1 second");
        opened.push(...(yield* window.opened));
        expect(opened).toStrictEqual([web, "mailto:mara@example.com"]);
        expect(page.url()).toBe(address);
        expect(
          yield* promise(() =>
            sheet("report.pdf", 1)
              .getByRole("link")
              .evaluateAll((all) => all.map((each) => each.ariaLabel)),
          ),
        ).toStrictEqual([web, "mailto:mara@example.com", "Page 3"]);

        yield* click("The third sheet");
        const third = promise(() =>
          Promise.all([
            view("report.pdf").evaluate((each) => each.getBoundingClientRect().top),
            sheet("report.pdf", 3).evaluate((each) => {
              const { top, height } = each.getBoundingClientRect();
              return top + height / 2;
            }),
          ]),
        );
        yield* settled(third, ([view_, middle]) => Math.abs(view_ - middle) < 2);
        yield* drawn("report.pdf", 3);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "goes to the point a link names on a page that is turned, and has the text over the drawing there, in larger units and on a flat page",
    () =>
      Effect.gen(function* () {
        const { open, view, sheet, drawn } = yield* pdfWindow({ "turned.pdf": turned });
        yield* open("turned.pdf");
        yield* drawn("turned.pdf", 1);
        const top = (number: number) =>
          promise(() =>
            sheet("turned.pdf", number).evaluate((each) => {
              const box = each.getBoundingClientRect();
              const above = each
                .closest('[data-testid="pdf-ui/pages"]')
                ?.getBoundingClientRect().top;
              return ((above ?? 0) - box.top) / box.height;
            }),
          );
        // How much of the page lies above the point: 180 of 600 points, and its left, its bottom and its right edge are
        // the top of the page when that is turned by 90, 180 and 270 degrees.
        for (const [at, part] of [180 / 600, 100 / 400, 420 / 600, 300 / 400].entries()) {
          yield* promise(() => view("turned.pdf").evaluate((each) => void (each.scrollTop = 0)));
          yield* promise(() =>
            sheet("turned.pdf", 1).getByText(`Turned ${turns[at]}`, { exact: true }).click(),
          );
          yield* settled(top(at + 2), (found) => Math.abs(found - part) < 0.005);
        }
        const column = sheet("turned.pdf", 8).getByText("HMHM", { exact: true });
        yield* promise(() => sheet("turned.pdf", 8).scrollIntoViewIfNeeded());
        yield* promise(() => column.waitFor());
        yield* promise(() => column.scrollIntoViewIfNeeded());
        const ends = yield* promise(() =>
          column.evaluate((each) => {
            const { left, right, top, bottom } = each.getBoundingClientRect();
            const at = (y: number) => document.elementFromPoint((left + right) / 2, y) === each;
            return [bottom - top > 3 * (right - left), at(top + 3), at(bottom - 3)];
          }),
        );
        expect(ends).toStrictEqual([true, true, true]);
        for (const number of [2, 3, 4, 5, 6, 7]) {
          yield* promise(() => sheet("turned.pdf", number).scrollIntoViewIfNeeded());
          yield* drawn("turned.pdf", number);
          const word = sheet("turned.pdf", number).getByText("Harbor", { exact: true });
          yield* promise(() => word.waitFor());
          yield* promise(() => word.scrollIntoViewIfNeeded());
          // The sides of the drawn letters, and those of the word that a pointer selects.
          const [ink, text, hit] = yield* promise(() =>
            word.evaluate((each) => {
              const canvas = each.closest("[role=region]")?.querySelector("canvas");
              const pixels = canvas
                ?.getContext("2d")
                ?.getImageData(0, 0, canvas.width, canvas.height);
              if (canvas == null || pixels === undefined) throw new Error("no drawing");
              const xs: Array<number> = [];
              const ys: Array<number> = [];
              for (let at = 0; at < pixels.data.length; at += 4)
                if ((pixels.data[at] ?? 255) < 128) {
                  xs.push((at / 4) % canvas.width);
                  ys.push(Math.floor(at / 4 / canvas.width));
                }
              const box = canvas.getBoundingClientRect();
              const scale = box.width / canvas.width;
              const span = each.getBoundingClientRect();
              const ends = (all: ReadonlyArray<number>) => [
                all.reduce((a, b) => Math.min(a, b)) * scale,
                all.reduce((a, b) => Math.max(a, b)) * scale,
              ];
              return [
                [...ends(xs), ...ends(ys)],
                [
                  span.left - box.left,
                  span.right - box.left,
                  span.top - box.top,
                  span.bottom - box.top,
                ],
                document.elementFromPoint(
                  (span.left + span.right) / 2,
                  (span.top + span.bottom) / 2,
                ) === each,
              ] as const;
            }),
          );
          expect(hit).toBe(true);
          const [left = 0, right = 0, high = 0, low = 0] = ink;
          const [from, to, above, below] = text;
          const across = number === 3 || number === 5;
          const size = across ? to - from : below - above;
          // A letter is lower than its line, and has some space at its sides.
          for (const near of across ? [above - high, below - low] : [from - left, to - right])
            expect(Math.abs(near)).toBeLessThan(size / 6);
          for (const inside of across ? [left - from, to - right] : [high - above, below - low]) {
            expect(inside).toBeGreaterThan(-size / 10);
            expect(inside).toBeLessThan(size / 2);
          }
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "lays out the text at the end of a dense page once the pointer is on it, and copies it then",
    () =>
      Effect.gen(function* () {
        const { page, open, drawn, sheet } = yield* pdfWindow({ "dense.pdf": dense(20, 150) });
        yield* open("dense.pdf");
        yield* drawn("dense.pdf", 1);
        const last = sheet("dense.pdf", 1).getByText("w2999", { exact: true });
        yield* promise(() => last.waitFor({ state: "attached", timeout: 30_000 }));
        const shown = promise(() => last.evaluate((each) => each.checkVisibility()));
        expect(yield* shown).toBe(false);
        const picture = promise(() =>
          sheet("dense.pdf", 1).getByRole("img", { name: "w2999" }).count(),
        );
        expect(yield* picture).toBe(1);
        yield* promise(() => sheet("dense.pdf", 1).evaluate((each) => each.scrollIntoView(false)));
        // The word is at 380 by 20 points of a page of 400 by 500.
        const box = yield* promise(() => sheet("dense.pdf", 1).boundingBox());
        if (box === null) throw new Error("the page has no box");
        const at = { x: box.x + (383 / 400) * box.width, y: box.y + (479 / 500) * box.height };
        yield* promise(() => page.mouse.move(at.x, at.y));
        yield* settled(shown, (visible) => visible);
        expect(yield* picture).toBe(0);
        const word = yield* promise(() => last.boundingBox());
        if (word === null) throw new Error("the word has no box");
        const middle = word.y + word.height / 2;
        yield* promise(async () => {
          await page.mouse.move(word.x + 0.5, middle);
          await page.mouse.down();
          await page.mouse.move(word.x + word.width - 0.5, middle, { steps: 8 });
          await page.mouse.up();
        });
        expect(yield* promise(() => page.evaluate(() => getSelection()?.toString()))).toBe("w2999");
        // The pointer goes on to a word of another part, and the selected one still shows its selection.
        const other = sheet("dense.pdf", 1).getByText("w2099", { exact: true });
        yield* promise(() =>
          page.mouse.move(at.x, box.y + ((480 - (460 / 149) * 45 - 1) / 500) * box.height),
        );
        yield* settled(
          promise(() => other.evaluate((each) => each.checkVisibility())),
          (visible) => visible,
        );
        expect(yield* shown).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draws a scan of 140 million pixels, and says that a larger picture is missing",
    () =>
      Effect.gen(function* () {
        const { page, open, close, drawn, sheet } = yield* pdfWindow({
          "scan.pdf": scan(14_000, 10_000),
          "larger.pdf": scan(16_000, 10_000),
        });
        // The color at the upper bar of the F, below that bar and at its stem.
        const seen = (name: string) =>
          promise(() =>
            sheet(name, 1)
              .locator("canvas")
              .evaluate((canvas: HTMLCanvasElement) =>
                [
                  [0.7, 0.2],
                  [0.7, 0.8],
                  [0.3, 0.8],
                ].map(([x = 0, y = 0]) => [
                  ...(canvas
                    .getContext("2d")
                    ?.getImageData(x * canvas.width, y * canvas.height, 1, 1)
                    .data.slice(0, 3) ?? []),
                ]),
              ),
          );
        const [black, white] = [
          [0, 0, 0],
          [255, 255, 255],
        ];
        const missing = page.getByText("Some pictures in this PDF are missing.", { exact: true });
        yield* open("scan.pdf");
        yield* drawn("scan.pdf", 1);
        expect(yield* seen("scan.pdf")).toStrictEqual([black, white, black]);
        expect(yield* promise(() => missing.count())).toBe(0);
        yield* close("scan.pdf");
        yield* open("larger.pdf");
        yield* drawn("larger.pdf", 1);
        yield* promise(() => missing.waitFor());
        expect(yield* seen("larger.pdf")).toStrictEqual([white, white, white]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draws Chinese text without an embedded font and JPEG 2000 and JBIG2 pictures, with data files it asks pico for once, and says what is missing while it has none and pico is away",
    () =>
      Effect.gen(function* () {
        const { page, open, close, drawn, sheet } = yield* pdfWindow({
          "plain.pdf": numbered(1),
          "pictures.pdf": pictures,
          "written.pdf": written,
        });
        const asked: Array<string> = [];
        // While severed, the connection breaks as the window asks for a data file, and no other one is let through.
        const wire = { severed: false, down: false, cut: () => {} };
        yield* promise(() =>
          page.routeWebSocket(/.*/u, (client) => {
            if (wire.down) return void client.close();
            const server = client.connectToServer();
            wire.cut = () => {
              wire.down = true;
              void client.close();
              void server.close();
            };
            client.onMessage((message) => {
              const name = /pico\/pdf-ui\/read.*?"name":"([^"]+)"/u.exec(String(message))?.[1];
              if (name !== undefined) asked.push(name);
              if (name === undefined || !wire.severed) server.send(message);
              else wire.cut();
            });
          }),
        );
        yield* promise(() => page.reload());

        const colorsOf = (name: string, points: ReadonlyArray<readonly [number, number]>) =>
          promise(() =>
            sheet(name, 1)
              .locator("canvas")
              .evaluate((canvas: HTMLCanvasElement, at) => {
                const context = canvas.getContext("2d");
                return at.map(([x, y]) => {
                  const scale = canvas.width / 400;
                  const pixel = context?.getImageData(x * scale, y * scale, 1, 1).data ?? [];
                  return [...pixel].slice(0, 3).map((value) => Math.round(value / 64));
                });
              }, points),
          );
        yield* open("pictures.pdf");
        yield* drawn("pictures.pdf", 1);
        expect(
          yield* colorsOf("pictures.pdf", [
            [60, 100],
            [180, 100],
            [60, 400],
            [180, 400],
          ]),
        ).toStrictEqual([
          [3, 0, 0],
          [0, 1, 3],
          [0, 0, 0],
          [4, 4, 4],
        ]);
        expect(asked.toSorted()).toStrictEqual(["wasm/jbig2.wasm", "wasm/openjpeg.wasm"]);

        const inked = (name: string) =>
          promise(() =>
            sheet(name, 1)
              .locator("canvas")
              .evaluate((canvas: HTMLCanvasElement) => {
                const scale = canvas.width / 400;
                const data =
                  canvas
                    .getContext("2d")
                    ?.getImageData(30 * scale, 150 * scale, 200 * scale, 70 * scale).data ?? [];
                return [...data].filter((value, at) => at % 4 === 0 && value < 128).length;
              }),
          );
        const gap = page.getByText(
          "Some text in this PDF is missing. It needs a font file that this device gets when connected to pico.",
        );
        wire.severed = true;
        yield* open("written.pdf");
        yield* promise(() => gap.waitFor({ timeout: 30_000 }));
        yield* drawn("written.pdf", 1);
        expect(yield* inked("written.pdf")).toBe(0);
        wire.severed = false;
        wire.down = false;
        yield* promise(() => gap.waitFor({ state: "detached", timeout: 60_000 }));
        expect(yield* inked("written.pdf")).toBeGreaterThan(100);

        const before = asked.length;
        yield* Effect.sleep("1 second");
        yield* close("written.pdf");
        wire.cut();
        yield* open("written.pdf");
        yield* drawn("written.pdf", 1);
        expect(yield* inked("written.pdf")).toBeGreaterThan(100);
        expect(asked.length).toBe(before);
        expect(yield* promise(() => gap.count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});
