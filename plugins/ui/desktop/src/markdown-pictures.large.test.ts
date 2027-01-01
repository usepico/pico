// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { drawn, plain } from "@usepico/images/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { closeTab, promise, settled } from "../test/layout-window.ts";
import {
  bodyOf,
  demoWindow,
  instrument,
  opener,
  picturesHome,
  startSampling,
  stopSampling,
  svgForms,
  urlCounts,
} from "../test/markdown-pictures.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";

const away = "pico is not connected.";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("pictures in a markdown file of the file page", (it) => {
  it.effect(
    "show each local picture in place no wider than the column with its alt text, say why one is not drawn, keep the web pictures and the HTML as they were, and leave the document whole",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picturesHome();
        yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        const requests: Array<string> = [];
        window.page.on("request", (request) => void requests.push(request.url()));
        yield* opener(window, "guide.md");
        const body = bodyOf(window, "guide.md");
        const drawnPictures = body.locator("img");
        yield* promise(() => body.getByText("Last paragraph.").waitFor({ timeout: 30_000 }));
        // Every picture is near the top of this page or within one view of it, but the filler pushes the last ones away.
        yield* settled(
          promise(() =>
            drawnPictures.evaluateAll((all) => all.map((each) => (each as HTMLImageElement).alt)),
          ),
          (alts) => ["Dock", "", "x", "y", "z", "q", "wide"].every((alt) => alts.includes(alt)),
          "30 seconds",
        );
        const shown = yield* promise(() =>
          drawnPictures.evaluateAll((all) =>
            all.map((each) => {
              const img = each as HTMLImageElement;
              return { alt: img.alt, drawn: img.complete && img.naturalWidth > 0 };
            }),
          ),
        );
        expect(shown.map(({ alt }) => alt).slice(0, 7)).toStrictEqual([
          "Dock",
          "",
          "x",
          "y",
          "z",
          "q",
          "wide",
        ]);
        expect(shown.every(({ drawn }) => drawn)).toBe(true);
        const column = yield* promise(() => body.evaluate((each) => each.clientWidth));
        const widths = yield* promise(() =>
          drawnPictures.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().width)),
        );
        expect(widths.every((width) => width <= column)).toBe(true);
        expect(widths[0]).toBe(120);

        const text = yield* promise(() => body.innerText());
        for (const line of [
          "gone (file not found)",
          "dir (not an image)",
          "pdf (not an image)",
          ":12",
          "cut (contains errors)",
          "huge (more than 20 MiB)",
        ])
          expect(text).toContain(line);
        expect(text).toContain("Last paragraph.");
        expect(text).toContain("Lost (file not found)");
        expect(yield* promise(() => body.getByRole("link", { name: "gone" }).count())).toBe(1);
        expect(yield* promise(() => body.locator("a a, a [role=link]").count())).toBe(0);
        expect(
          yield* promise(() => body.locator('a[href="https://example.com/linked"] img').count()),
        ).toBe(1);
        expect(yield* promise(() => body.locator("table img").count())).toBe(1);
        expect(yield* promise(() => body.locator("li img").count())).toBe(1);
        expect(yield* promise(() => body.locator("blockquote img").count())).toBe(1);
        expect(
          yield* promise(() => body.locator('a[href="https://example.com/w.png"]').innerText()),
        ).toBe("web");
        expect(text).toContain('<img src="img/dock.png" alt="html">');
        expect(requests.filter((url) => url.includes("example.com"))).toStrictEqual([]);
        expect(yield* promise(() => body.locator('[role="alert"], [role="status"]').count())).toBe(
          0,
        );
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "reserve the box of an SVG at the size Chromium lays the file out at, whatever its root tells",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picturesHome();
        yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* opener(window, "svgs.md");
        const body = bodyOf(window, "svgs.md");
        yield* settled(
          promise(() => body.locator("img").count()),
          (count) => count === Object.keys(svgForms).length,
          "30 seconds",
        );
        yield* Effect.sleep("2 seconds");
        const sizes = yield* promise(() =>
          body.locator("img").evaluateAll((all) =>
            all.map((each) => {
              const img = each as HTMLImageElement;
              const { width, height } = img.getBoundingClientRect();
              return {
                alt: img.alt,
                width,
                height,
                natural: [img.naturalWidth, img.naturalHeight],
              };
            }),
          ),
        );
        expect(sizes.length).toBe(Object.keys(svgForms).length);
        for (const { alt, width, height, natural } of sizes) {
          expect(Math.abs(width - (natural[0] ?? 0)), `${alt} width`).toBeLessThanOrEqual(1);
          expect(Math.abs(height - (natural[1] ?? 0)), `${alt} height`).toBeLessThanOrEqual(1);
        }
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "follow a picture that is replaced on disk with no blank frame and no jump, keep the pictures of an edited document without reading them again, and never draw another folder's picture after a link",
    () =>
      Effect.gen(function* () {
        const { home, data } = yield* picturesHome();
        yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* instrument(window);
        yield* opener(window, "guide.md");
        const body = bodyOf(window, "guide.md");
        const dock = body.locator('img[alt="Dock"]');
        yield* promise(() => dock.waitFor({ timeout: 30_000 }));
        yield* promise(() =>
          body.evaluate((each) => {
            each.scrollTop = 40;
          }),
        );
        yield* Effect.sleep("1 second");
        const before = yield* urlCounts(window);

        yield* startSampling(window, "guide.md");
        // macOS sometimes reports no event at all for a write (issue #719), even to a watcher of the test's own, and the
        // file then waits for the next write. So the file is written again, with other bytes, until a picture follows.
        let followed = false;
        for (let attempt = 0; attempt < 5 && !followed; attempt++) {
          const replaced = yield* drawn(plain(120, 60 - attempt), "png");
          yield* Effect.promise(() => writeFile(`${data}/docs/img/dock.png`, replaced));
          for (let wait = 0; wait < 24 && !followed; wait++) {
            yield* Effect.sleep("250 millis");
            followed = (yield* urlCounts(window)).created > before.created;
          }
        }
        expect(followed).toBe(true);
        yield* Effect.sleep("2 seconds");
        const frames = yield* stopSampling(window);
        const dockFrames = frames.map((frame) => frame.pictures.find(({ alt }) => alt === "Dock"));
        // A browser leaves an img incomplete for some frames when it gets the blob URL of new bytes, on main as
        // well (issue #691). One run of such frames is allowed here, and never a missing or a broken picture.
        const lacking = dockFrames.flatMap((each, at) => (each?.drawn === true ? [] : [at]));
        expect(
          lacking.filter((at) => dockFrames[at] === undefined || dockFrames[at]?.broken === true),
          "replacement frames with no Dock picture or a broken one",
        ).toStrictEqual([]);
        expect(
          lacking.filter((at, i) => i > 0 && at !== (lacking[i - 1] ?? 0) + 1),
          "replacement frames that start a second run without the decoded Dock picture",
        ).toStrictEqual([]);
        expect(new Set(frames.map(({ scrollTop }) => scrollTop)).size).toBe(1);

        const afterReplace = yield* urlCounts(window);
        yield* startSampling(window, "guide.md");
        let appended = false;
        for (let attempt = 0; attempt < 5 && !appended; attempt++) {
          yield* Effect.promise(() =>
            appendFile(
              `${data}/docs/guide.md`,
              attempt === 0 ? "\n\nAppended on disk." : "\n\nMore.",
            ),
          );
          appended = yield* promise(() =>
            body
              .getByText("Appended on disk.")
              .waitFor({ timeout: 6_000 })
              .then(
                () => true,
                () => false,
              ),
          );
        }
        expect(appended).toBe(true);
        yield* Effect.sleep("1 second");
        const edited = yield* stopSampling(window);
        expect(
          edited.filter((frame) =>
            frame.pictures.some(({ alt, drawn }) => alt === "Dock" && !drawn),
          ).length,
          "edit frames with an undrawn Dock picture",
        ).toBe(0);
        expect((yield* urlCounts(window)).created).toBe(afterReplace.created);

        yield* closeTab(window, body);
        yield* opener(window, "a.md");
        const other = bodyOf(window, "a.md");
        yield* promise(() => other.locator("img").waitFor({ timeout: 30_000 }));
        expect(
          yield* promise(() =>
            other.locator("img").evaluate((each) => (each as HTMLImageElement).naturalWidth),
          ),
        ).toBe(40);
        yield* startSampling(window, "guide.md");
        yield* promise(() => other.getByRole("link", { name: "to the guide" }).click());
        yield* promise(() =>
          bodyOf(window, "guide.md").locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }),
        );
        yield* Effect.sleep("1 second");
        const moved = yield* stopSampling(window);
        const widthsSeen = new Set(
          moved.flatMap((frame) =>
            frame.pictures
              .filter(({ alt, drawn }) => alt === "Dock" && drawn)
              .map(({ width }) => width),
          ),
        );
        expect([...widthsSeen]).toStrictEqual([120]);
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "keep a picture drawn in every frame while edits of its document give it another key, and read nothing again",
    () =>
      Effect.gen(function* () {
        const { home, data } = yield* picturesHome();
        yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* instrument(window);
        yield* opener(window, "guide.md");
        const body = bodyOf(window, "guide.md");
        yield* promise(() => body.locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("1 second");
        const guide = `${data}/docs/guide.md`;
        const edits: ReadonlyArray<{
          readonly name: string;
          readonly change: (text: string) => string;
          readonly done: () => Promise<unknown>;
        }> = [
          {
            name: "a paragraph inserted above",
            change: (text) => text.replace("# Guide\n\n", "# Guide\n\nTop paragraph.\n\n"),
            done: () => body.getByText("Top paragraph.").waitFor({ timeout: 6_000 }),
          },
          {
            name: "a picture inserted before it in its paragraph",
            change: (text) =>
              text.replace("![Dock](img/dock.png) ", "![New](img/wide.png) ![Dock](img/dock.png) "),
            done: () => body.locator('img[alt="New"]').waitFor({ timeout: 6_000 }),
          },
          {
            name: "a word changed in its paragraph",
            change: (text) => text.replace("![q](", "Reworded. ![q]("),
            done: () => body.getByText("Reworded.", { exact: false }).waitFor({ timeout: 6_000 }),
          },
          {
            name: "the paragraph above deleted",
            change: (text) => text.replace("Top paragraph.\n\n", ""),
            done: () =>
              body.getByText("Top paragraph.").waitFor({ state: "detached", timeout: 6_000 }),
          },
        ];
        const report: Record<string, { missing: number; ms: number; created: number }> = {};
        for (const { name, change, done } of edits) {
          const before = yield* urlCounts(window);
          yield* startSampling(window, "guide.md");
          let followed = false;
          for (let attempt = 0; attempt < 5 && !followed; attempt++) {
            const text = yield* Effect.promise(() => readFile(guide, "utf8"));
            yield* Effect.promise(() =>
              writeFile(guide, attempt === 0 ? change(text) : `${text} `),
            );
            followed = yield* promise(() =>
              done().then(
                () => true,
                () => false,
              ),
            );
          }
          expect(followed, name).toBe(true);
          yield* Effect.sleep("1500 millis");
          const frames = yield* stopSampling(window);
          let ms = 0;
          let missing = 0;
          frames.forEach((frame, at) => {
            const dock = frame.pictures.find(({ alt }) => alt === "Dock");
            if (dock !== undefined && dock.drawn) return;
            missing += 1;
            ms += (frames[at + 1]?.t ?? frame.t) - frame.t;
          });
          report[name] = {
            missing,
            ms: Math.round(ms),
            created: (yield* urlCounts(window)).created - before.created,
          };
        }
        // A program that writes a picture in two goes leaves a file that is no picture for a moment. The picture
        // stays on screen for the 3 s a cut one does.
        const emptied = yield* urlCounts(window);
        yield* startSampling(window, "guide.md");
        const bytes = yield* drawn(plain(100, 50), "png");
        yield* Effect.promise(() => writeFile(`${data}/docs/img/dock.png`, bytes.subarray(0, 4)));
        yield* Effect.sleep("1500 millis");
        yield* Effect.promise(() => writeFile(`${data}/docs/img/dock.png`, bytes));
        yield* Effect.sleep("1 second");
        const writtenFrames = yield* stopSampling(window);
        const emptyLog = writtenFrames.filter(
          (frame) => frame.pictures.find(({ alt }) => alt === "Dock")?.drawn !== true,
        ).length;
        yield* Effect.log(`EMPTIED ${emptyLog} frames without the Dock picture`);
        expect(emptyLog, "frames without the Dock picture while its file is written").toBe(0);
        // Sampling ends inside the 3 s, so a write that macOS did not report (issue #719) and the write again that
        // follows it are not counted.
        let rewritten = false;
        for (let attempt = 0; attempt < 5 && !rewritten; attempt++) {
          for (let wait = 0; wait < 24 && !rewritten; wait++) {
            yield* Effect.sleep("250 millis");
            rewritten = (yield* urlCounts(window)).created > emptied.created;
          }
          if (!rewritten)
            yield* Effect.promise(() => writeFile(`${data}/docs/img/dock.png`, bytes));
        }
        expect(rewritten).toBe(true);
        yield* Effect.log(
          `REKEY ${Object.entries(report)
            .map(
              ([name, { missing, ms, created }]) =>
                `${name}: ${missing} frames, ${ms} ms, ${created} read`,
            )
            .join("; ")}`,
        );
        for (const [name, { missing, created }] of Object.entries(report)) {
          expect(missing, `${name}: frames without the Dock picture`).toBe(0);
          expect(created, `${name}: pictures read again`).toBeLessThanOrEqual(1);
        }
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "read the pictures within one view of the page and leave the farther ones as boxes until the page scrolls to them",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picturesHome();
        yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* opener(window, "tall.md");
        const body = bodyOf(window, "tall.md");
        yield* promise(() => body.getByText("Paragraph 160.").waitFor({ timeout: 30_000 }));
        yield* promise(() => body.locator('img[alt="p4"]').waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("2 seconds");
        const places = () =>
          promise(() =>
            body.evaluate((each) => {
              const view = each.getBoundingClientRect();
              return {
                height: view.height,
                pictures: [...each.querySelectorAll("[data-testid='files-ui/picture']")].map(
                  (box) => ({
                    below: box.getBoundingClientRect().top - view.bottom,
                    drawn: box.querySelector("img") !== null,
                  }),
                ),
              };
            }),
          );
        const first = yield* places();
        const near = first.pictures.filter(({ below }) => below < first.height * 0.8);
        const far = first.pictures.filter(({ below }) => below > first.height * 1.3);
        expect(near.length).toBeGreaterThan(0);
        expect(far.length).toBeGreaterThan(0);
        expect(near.every(({ drawn }) => drawn)).toBe(true);
        expect(far.some(({ drawn }) => drawn)).toBe(false);
        yield* promise(() =>
          body.evaluate((each) => {
            each.scrollTop = each.scrollHeight;
          }),
        );
        yield* settled(places(), ({ pictures }) => pictures.at(-1)?.drawn === true, "30 seconds");

        yield* opener(window, "table.md");
        const rows = bodyOf(window, "table.md");
        yield* promise(() => rows.locator('img[alt="r1"]').waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("2 seconds");
        const drawnRows = yield* promise(() => rows.locator("img").count());
        expect(drawnRows).toBeGreaterThan(0);
        expect(drawnRows).toBeLessThan(40);
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "show a picture and a document seen before while pico is stopped, say a picture never seen is available when connected, and give the pictures up when their tab closes",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picturesHome();
        const daemon = yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* instrument(window);
        yield* opener(window, "guide.md");
        const body = bodyOf(window, "guide.md");
        yield* promise(() => body.locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("3 seconds");
        yield* opener(window, "a.md");
        yield* promise(() => bodyOf(window, "a.md").locator("img").waitFor({ timeout: 30_000 }));
        yield* settled(
          urlCounts(window),
          ({ created, revoked }) => created - revoked === 1,
          "20 seconds",
        );
        yield* closeTab(window, bodyOf(window, "a.md"));
        yield* promise(() => window.page.locator('.dv-tab[aria-label="guide.md"]').click());
        yield* promise(() => body.locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }));
        yield* closeTab(window, body);
        yield* settled(
          urlCounts(window),
          ({ created, revoked }) => created > 0 && created === revoked,
          "20 seconds",
        );
        yield* daemon.stop;
        yield* opener(window, "guide.md");
        yield* promise(() => body.locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }));
        yield* promise(() =>
          window.page.getByText(away).and(window.page.locator("p")).waitFor({ timeout: 30_000 }),
        );
        yield* promise(() => body.getByText("Last paragraph.").waitFor({ timeout: 30_000 }));
        expect(yield* promise(() => body.innerText())).toContain("Filler paragraph 1.");
        yield* settled(
          promise(() => body.innerText()),
          (text) => text.includes("gone (available when connected to pico)"),
          "20 seconds",
        );
      }).pipe(Effect.scoped),
    420_000,
  );
});
