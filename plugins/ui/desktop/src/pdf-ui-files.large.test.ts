// @effect-diagnostics nodeBuiltinImport:off
import { writeFile } from "node:fs/promises";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import {
  dense,
  hostile,
  line,
  locked,
  numbered,
  pdfOf,
  pdfWith,
  slowPdf,
} from "../test/pdf-ui-samples.ts";
import { pdfWindow } from "../test/pdf-ui-window.ts";
import { phoneWindow } from "../test/phone-window.ts";
import { FirstParty, picoHomeWith, saying, scriptOn, startDaemon } from "../test/pico.ts";
import { makeDirectory } from "@usepico/ui-page/testing";
import { promise, settled } from "../test/window-tabs.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T5P1";

const changedLine =
  "This PDF changed and the new version cannot be shown because it contains errors. This is the last version that could be shown.";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the files that pico/pdf-ui opens", (it) => {
  it.effect(
    "replaces the pages in one step where the reader is when the file changes, and keeps them with a line while the file is cut",
    () =>
      Effect.gen(function* () {
        const { page, data, open, view, drawn, sheet } = yield* pdfWindow({
          "log.pdf": numbered(30, "Old"),
        });
        yield* open("log.pdf");
        yield* drawn("log.pdf", 1);
        yield* promise(() =>
          sheet("log.pdf", 12).evaluate((each) => {
            const scroller = each.closest('[data-testid="pdf-ui/pages"]');
            if (scroller !== null) scroller.scrollTop = (each as HTMLElement).offsetTop + 100;
          }),
        );
        yield* drawn("log.pdf", 12);
        const top = promise(() => view("log.pdf").evaluate((each) => each.scrollTop));
        const before = yield* top;
        // Counts the frames in which the page in view has no drawing.
        yield* promise(() =>
          page.evaluate(() => {
            const seen = { frames: 0, blank: 0 };
            Object.assign(window, { seen });
            const look = () => {
              const pages = [...document.querySelectorAll('[data-testid="pdf-ui/page"]')];
              const twelfth = pages.find((each) => each.ariaLabel?.startsWith("Page 12 "));
              seen.frames += 1;
              if (twelfth?.querySelector("canvas") == null) seen.blank += 1;
              requestAnimationFrame(look);
            };
            look();
          }),
        );
        const path = `${data}/log.pdf`;
        yield* promise(() => writeFile(path, numbered(30, "New")));
        yield* promise(() => sheet("log.pdf", 12).getByText("New 12").waitFor());
        expect(yield* top).toBe(before);

        const note = page.getByText(changedLine);
        // A writer that empties the file first leaves no byte of a PDF for a while.
        yield* promise(() => writeFile(path, ""));
        yield* promise(() => note.waitFor());
        expect(yield* promise(() => sheet("log.pdf", 12).getByText("New 12").count())).toBe(1);
        expect(yield* top).toBe(before);
        yield* promise(() => writeFile(path, numbered(30, "Newer")));
        yield* promise(() => sheet("log.pdf", 12).getByText("Newer 12").waitFor());
        expect(yield* promise(() => note.count())).toBe(0);
        const seen = yield* promise(() =>
          page.evaluate(
            () =>
              (window as unknown as { seen: { readonly frames: number; readonly blank: number } })
                .seen,
          ),
        );
        expect(seen.blank).toBe(0);
        expect(seen.frames).toBeGreaterThan(20);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "ends the worker and lets the canvases go when the tab closes while a page is drawn or the file is parsed, and has one worker for each open PDF",
    () =>
      Effect.gen(function* () {
        const { page, open, close, drawn, sheet } = yield* pdfWindow({
          "slow.pdf": slowPdf(600_000),
          "log.pdf": numbered(3),
          "stuck.pdf": numbered(4),
          "silent.pdf": numbered(1),
        });
        const workers = Effect.sync(
          () => page.workers().filter((each) => each.url().includes("pdf-worker")).length,
        );
        const canvases = promise(() =>
          page.evaluate(
            () =>
              [...(window as unknown as { made: Set<HTMLCanvasElement> }).made].filter(
                ({ width, height }) => width > 300 && height > 150,
              ).length,
          ),
        );
        yield* promise(() =>
          page.evaluate(() => {
            const made = new Set<Element>();
            Object.assign(window, { made });
            const create = document.createElement.bind(document);
            document.createElement = ((name: string) => {
              const element = create(name);
              if (name === "canvas") made.add(element);
              return element;
            }) as typeof document.createElement;
          }),
        );
        const attached = promise(() =>
          page.evaluate(() => document.querySelectorAll("canvas").length),
        );
        expect(yield* workers).toBe(0);
        expect(yield* attached).toBe(0);
        yield* open("log.pdf");
        yield* drawn("log.pdf", 1);
        expect(yield* workers).toBe(1);
        yield* open("slow.pdf");
        const held = yield* canvases;
        yield* settled(canvases, (count) => count > held, "30 seconds");
        expect(yield* workers).toBe(2);
        yield* close("slow.pdf");
        yield* settled(workers, (count) => count === 1, "3 seconds");

        // The worker never hears of what is lost, so the window waits for it for good, as for one that takes long.
        yield* promise(() =>
          page.evaluate(() => {
            const stuck = { lost: "GetDocRequest", sent: false, clicked: 0, ended: 0 };
            Object.assign(window, { stuck });
            addEventListener("click", () => (stuck.clicked = performance.now()), true);
            window.Worker = class extends Worker {
              override postMessage(...sent: ReadonlyArray<unknown>) {
                const { action } = sent[0] as { readonly action?: string };
                if (action === stuck.lost) stuck.sent = true;
                else super.postMessage(...(sent as [unknown, Array<Transferable>]));
              }
              override terminate() {
                stuck.ended = performance.now();
                super.terminate();
              }
            };
          }),
        );
        yield* open("stuck.pdf");
        yield* promise(() =>
          page.waitForFunction(
            () => (window as unknown as { stuck: { readonly sent: boolean } }).stuck.sent,
          ),
        );
        expect(yield* workers).toBe(2);
        yield* close("stuck.pdf");
        yield* settled(workers, (count) => count === 1, "3 seconds");
        // A worker that has parsed its file gets a second to answer that it lets go, and this one cannot answer.
        const wait = yield* promise(() =>
          page.evaluate(() => {
            const { stuck } = window as unknown as {
              readonly stuck: { readonly clicked: number; readonly ended: number };
            };
            return stuck.ended - stuck.clicked;
          }),
        );
        expect(wait).toBeLessThan(1000);
        yield* close("log.pdf");
        yield* settled(workers, (count) => count === 0, "3 seconds");
        expect(yield* canvases).toBe(0);
        expect(yield* attached).toBe(0);

        // pdf.js measures text on a canvas in the document, and this worker does not answer that the document ends.
        yield* promise(() =>
          page.evaluate(() => {
            const { stuck } = window as unknown as { readonly stuck: { lost: string } };
            stuck.lost = "Terminate";
          }),
        );
        yield* open("silent.pdf");
        yield* drawn("silent.pdf", 1);
        yield* promise(() => sheet("silent.pdf", 1).getByText("Sheet 1").waitFor());
        expect(yield* attached).toBeGreaterThan(1);
        yield* close("silent.pdf");
        yield* settled(workers, (count) => count === 0, "5 seconds");
        expect(yield* attached).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "says in the place of the pages that they cannot be shown when the worker breaks before it gave their size",
    () =>
      Effect.gen(function* () {
        const { page, open, sheet } = yield* pdfWindow({ "log.pdf": numbered(3) });
        // The worker never hears that a page is asked for, and breaks then.
        yield* promise(() =>
          page.evaluate(() => {
            window.Worker = class extends Worker {
              override postMessage(...sent: ReadonlyArray<unknown>) {
                const { action } = sent[0] as { readonly action?: string };
                if (action !== "GetPage")
                  super.postMessage(...(sent as [unknown, Array<Transferable>]));
                else queueMicrotask(() => this.dispatchEvent(new ErrorEvent("error")));
              }
            };
          }),
        );
        yield* open("log.pdf");
        for (const at of [1, 2, 3])
          yield* promise(() =>
            sheet("log.pdf", at)
              .getByText("This page cannot be shown because it contains errors.")
              .waitFor({ timeout: 30_000 }),
          );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "says in one line why a PDF cannot be shown, and opens files made to hurt it without a request, a script or a window that stops",
    () =>
      Effect.gen(function* () {
        const { page, open, close, view, drawn, sheet, window } = yield* pdfWindow({
          "locked.pdf": locked(),
          "wrong.pdf": "%PDF-1.7\nno document\n%%EOF\n",
          "empty.pdf": "",
          "none.pdf": pdfOf([
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Count 0 /Kids [] >>",
          ]),
          ...hostile,
          "crowd.pdf": dense(20, 6000),
        });
        const requests: Array<string> = [];
        page.on("request", (request) => requests.push(request.url()));
        const broken = "This PDF cannot be shown because it contains errors.";
        for (const [name, said] of [
          ["locked.pdf", "This PDF is password protected, so it is not shown."],
          ["wrong.pdf", broken],
          ["empty.pdf", broken],
          ["none.pdf", "This PDF has no pages."],
        ] as const) {
          yield* open(name);
          yield* promise(() => page.getByText(said, { exact: true }).waitFor());
          expect(yield* promise(() => view(name).getByTestId("pdf-ui/page").count())).toBe(0);
          yield* close(name);
        }
        yield* open("cycle.pdf");
        yield* promise(() =>
          sheet("cycle.pdf", 1)
            .getByText("This page cannot be shown because it contains errors.")
            .waitFor(),
        );
        yield* close("cycle.pdf");
        yield* open("bomb.pdf");
        yield* drawn("bomb.pdf", 1);
        const middle = yield* promise(() =>
          sheet("bomb.pdf", 1)
            .locator("canvas")
            .evaluate((canvas: HTMLCanvasElement) => [
              ...(canvas.getContext("2d")?.getImageData(300, 300, 1, 1).data ?? []),
            ]),
        );
        expect(middle).toStrictEqual([255, 255, 255, 255]);
        yield* promise(() =>
          page.getByText("Some pictures in this PDF are missing.", { exact: true }).waitFor(),
        );
        yield* close("bomb.pdf");
        // pdf.js writes no more than 100,000 texts of a page.
        yield* open("crowd.pdf");
        const texts = promise(() =>
          page.evaluate(
            () =>
              document.querySelectorAll('[data-testid="pdf-ui/page"] [role="presentation"]').length,
          ),
        );
        yield* settled(texts, (count) => count > 99_000, "60 seconds");
        yield* Effect.sleep("1 second");
        expect(yield* texts).toBeLessThan(101_000);
        yield* close("crowd.pdf");
        for (const name of ["recursive.pdf", "huge.pdf", "flat.pdf", "script.pdf"]) {
          yield* open(name);
          yield* drawn(name, 1);
          const box = yield* promise(() => sheet(name, 1).boundingBox());
          expect(box?.height).toBeGreaterThan(90);
          expect(box?.height).toBeLessThan(2000);
          yield* promise(() => sheet(name, 1).click({ position: { x: 90, y: 200 } }));
          expect(yield* promise(() => view(name).getByRole("link").count())).toBe(0);
          yield* close(name);
        }
        yield* Effect.sleep("1 second");
        expect(yield* window.opened).toStrictEqual([]);
        expect(
          requests.filter((url) => !/^app:\/\/pico\/[0-9a-f]{12}\/(?:chunk|pdf)[^/]+$/u.test(url)),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "is on the phone's page too, at the phone's width and under its content policy",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const project = `${home.dir}/harbor`;
        yield* makeDirectory(project);
        yield* promise(() =>
          writeFile(`${project}/report.pdf`, pdfWith([{ draws: line("Harbor Tides") }])),
        );
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const { id } = (yield* script("pico/workspaces/create", {
          name: "harbor",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: s1,
          cwd: project,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WV0000000P1",
          text: saying("Read [the report](report.pdf)."),
        });
        const { page, logs } = yield* phoneWindow(home.home, {
          args: ["--force-device-scale-factor=3"],
        });
        yield* promise(() => page.getByRole("button", { name: "Back", exact: true }).click());
        yield* promise(() => page.locator(`[title$="${s1}"]`).click());
        yield* promise(() =>
          page.getByRole("link", { name: "the report" }).click({ timeout: 30_000 }),
        );
        const sheet = page.getByRole("region", { name: "Page 1 of 1" });
        yield* promise(() => sheet.locator("canvas").waitFor({ timeout: 30_000 }));
        yield* promise(() => sheet.getByText("Harbor Tides").waitFor());
        const sizes = yield* promise(() =>
          sheet.evaluate((each) => [
            each.getBoundingClientRect().width,
            each.querySelector("canvas")?.width,
          ]),
        );
        expect(sizes[1]).toBe(Math.round((sizes[0] ?? 0) * 3));
        expect(sizes[0]).toBeGreaterThan(320);
        expect(
          logs.filter((each) => /Content Security Policy|pageerror/u.test(each)),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "has the page that no plugin shows while pico/pdf-ui is off",
    () =>
      Effect.gen(function* () {
        const { page, open, view } = yield* pdfWindow(
          { "log.pdf": numbered(1) },
          { toml: '[plugins."@usepico/pdf-ui"]\nenabled = false\n' },
        );
        yield* open("log.pdf");
        yield* promise(() => page.getByText("No plugin shows this file").waitFor());
        yield* promise(() => page.getByTestId("files-ui/open-in-middle").waitFor());
        expect(yield* promise(() => view("log.pdf").count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});
