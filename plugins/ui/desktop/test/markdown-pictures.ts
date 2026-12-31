// @effect-diagnostics nodeBuiltinImport:off
// A home whose files-demo plugin opens markdown files with pictures in the file page, and what a test asks of the open page.
import * as Effect from "effect/Effect";
import { mkdir, writeFile } from "node:fs/promises";
import { drawn, photo, plain, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "./electron.ts";
import { filesDemo, type Opening } from "./files-ui-plugin.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  tabIn,
} from "./layout-window.ts";
import { picoHomeWith, startDaemon } from "./pico.ts";
import { written } from "./user-plugins.ts";
import type { Window } from "./electron.ts";

export const guideText = (abs: string) =>
  [
    "# Guide",
    "![Dock](img/dock.png) ![](../logo.svg) ![x](<" +
      abs +
      "/photo.jpg>) ![y](~/pics/a.webp) ![z](<img/two words.png>) ![q](img/two%20words.png)",
    "![wide](img/wide.png)",
    "![gone](img/missing.png) ![dir](img/folder) ![pdf](doc.pdf) ![cut](img/broken.png) ![huge](img/huge.png)",
    "[![Linked](img/dock.png)](https://example.com/linked) [![Lost](img/missing.png)](https://example.com/lost)",
    "| a | b |\n|---|---|\n| ![cell](img/dock.png) | text |",
    "- item ![li](img/dock.png)",
    "> quote ![bq](img/dock.png)",
    '![web](https://example.com/w.png) <img src="img/dock.png" alt="html">',
    ...Array.from({ length: 60 }, (_, at) => `Filler paragraph ${at + 1}.`),
    "Last paragraph.",
  ].join("\n\n");

export const mebibyte = 1_048_576;

// A picture after every fourth of 160 paragraphs, so that some are within a view of the top and some are far.
export const tallText = Array.from({ length: 160 }, (_, at) =>
  at % 4 === 3 ? `Paragraph ${at + 1}. ![p${at + 1}](img/dock.png)` : `Paragraph ${at + 1}.`,
).join("\n\n");

// docs/guide.md and the pictures it names, other/a.md with pictures of the same relative names that are of another size, and the files
// of the demo plugin that opens them.
export const picturesHome = (extra: ReadonlyArray<Opening> = [], toml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    const data = `${home.dir}/data`;
    const abs = `${home.dir}/abs`;
    const dock = yield* drawn(quarters(120, 60));
    const png = yield* drawn(plain(40, 40));
    const wide = yield* drawn(plain(4000, 100));
    const broken = dock.subarray(0, Math.floor(dock.length / 2));
    yield* Effect.promise(async () => {
      for (const dir of [`${data}/docs/img/folder`, `${data}/other/img`, abs, `${home.dir}/pics`])
        await mkdir(dir, { recursive: true });
      await writeFile(`${data}/docs/guide.md`, guideText(abs));
      await writeFile(`${data}/docs/tall.md`, tallText);
      await writeFile(`${data}/docs/img/dock.png`, dock);
      await writeFile(`${data}/docs/img/two words.png`, png);
      await writeFile(`${data}/docs/img/wide.png`, wide);
      await writeFile(`${data}/docs/img/broken.png`, broken);
      await writeFile(
        `${data}/docs/img/huge.png`,
        Buffer.concat([dock, Buffer.alloc(21 * mebibyte)]),
      );
      await writeFile(`${data}/docs/doc.pdf`, "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n");
      await writeFile(
        `${data}/logo.svg`,
        '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><rect width="48" height="24" fill="#3a7"/></svg>',
      );
      await writeFile(`${abs}/photo.jpg`, await new Bun.Image(dock).jpeg().bytes());
      await writeFile(`${home.dir}/pics/a.webp`, await new Bun.Image(png).webp().bytes());
      await writeFile(
        `${data}/other/a.md`,
        "# Other\n\n![Dock](img/dock.png)\n\n[to the guide](../docs/guide.md)",
      );
      await writeFile(`${data}/other/img/dock.png`, png);
    });
    yield* written(
      home.home,
      "files-demo",
      filesDemo([
        { label: "guide.md", path: `${data}/docs/guide.md` },
        { label: "a.md", path: `${data}/other/a.md` },
        { label: "tall.md", path: `${data}/docs/tall.md` },
        ...extra,
      ]),
    );
    return { home, data, abs };
  });

export const demoWindow = (home: { readonly home: string }) =>
  Effect.gen(function* () {
    const window = yield* launch(home.home, yield* tempDir);
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, "me/files-demo/demo");
    return window;
  });

export const opener = (window: Window, label: string) =>
  Effect.andThen(
    promise(() => tabIn(window, 0, "me/files-demo/demo").click()),
    promise(() => window.page.getByRole("button", { name: label, exact: true }).click()),
  );

export const bodyOf = ({ page }: Window, name: string) =>
  page.locator(`[role=region][tabindex="0"][aria-label="${name}"]:visible`);

// Counts the object URLs the page makes and gives up.
export const instrument = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => {
      const seen = { created: 0, revoked: 0 };
      const { createObjectURL, revokeObjectURL } = URL;
      URL.createObjectURL = (blob: Blob | MediaSource) => {
        seen.created += 1;
        return createObjectURL.call(URL, blob);
      };
      URL.revokeObjectURL = (url: string) => {
        seen.revoked += 1;
        revokeObjectURL.call(URL, url);
      };
      (globalThis as unknown as { pictures: typeof seen }).pictures = seen;
    }),
  );

export const urlCounts = (window: Window) =>
  promise(() =>
    window.page.evaluate(
      () => (globalThis as unknown as { pictures: { created: number; revoked: number } }).pictures,
    ),
  );

export interface Frame {
  readonly scrollTop: number;
  readonly pictures: ReadonlyArray<{
    readonly alt: string;
    readonly drawn: boolean;
    readonly width: number;
    readonly height: number;
  }>;
}

// Records, in each animation frame until it is stopped, the pictures the body shows and its scroll position.
export const startSampling = (window: Window, name: string) =>
  promise(() =>
    window.page.evaluate((label) => {
      const frames: Array<Frame> = [];
      let running = true;
      const tick = () => {
        const body = [...document.querySelectorAll(`[role=region][aria-label="${label}"]`)].find(
          (each) =>
            (each as HTMLElement).offsetParent !== null && each.querySelector("img") !== null,
        );
        if (body !== undefined)
          frames.push({
            scrollTop: body.scrollTop,
            pictures: [...body.querySelectorAll("img")].map((img) => {
              const { width, height } = img.getBoundingClientRect();
              return {
                alt: img.alt,
                drawn: img.complete && img.naturalWidth > 0,
                width,
                height,
              };
            }),
          });
        if (running) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const holder = globalThis as unknown as {
        sampled: { frames: Array<Frame>; stop: () => void };
      };
      holder.sampled = {
        frames,
        stop: () => {
          running = false;
        },
      };
    }, name),
  );

export const stopSampling = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => {
      const { sampled } = globalThis as unknown as {
        sampled: { frames: Array<Frame>; stop: () => void };
      };
      sampled.stop();
      return sampled.frames;
    }),
  );

export { BuiltApp, closeTab, startDaemon };
