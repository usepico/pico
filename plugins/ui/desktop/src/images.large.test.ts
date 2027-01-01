import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import {
  click,
  openFromTree,
  panels,
  promise,
  requestsSent,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, reading, scriptOn, startDaemon } from "../test/pico.ts";
import { stepsRowWith, toolResultSeq } from "../test/steps-row.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

// A home whose workspace demo holds s1, where the model read a PNG of each size.
const homeWithRead = (sizes: ReadonlyArray<readonly [width: number, height: number]>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    for (const [at, [width, height]] of sizes.entries()) {
      const path = `${project}/${width}x${height}.png`;
      const png = yield* drawn(quarters(width, height));
      yield* promise(() => Bun.write(path, png));
      const input = { session: s1, id: `01KDVDNAZ9GMVY4WD7SY5WV00${at}`, text: reading(path) };
      yield* script("pico/loop/send", input);
      const entries = script("pico/transcript/read", { session: s1, limit: 1000 });
      yield* settled(
        Effect.map(entries, (read) => JSON.stringify(read).split('"kind":"run-end"').length - 1),
        (ended) => ended === at + 1,
      );
    }
    const calls = [];
    for (const at of sizes.keys()) calls.push(yield* toolResultSeq(script, s1, at));
    return { home, daemon, calls };
  });

const launch = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    const sent = yield* requestsSent(window);
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    return { window, sent };
  });

// Opens the work of the run whose read got the result at this seq, and whose only step is the read.
const workOf = (window: Window, seq: number | undefined) =>
  Effect.gen(function* () {
    if (seq === undefined) return yield* Effect.die("the session has no such call");
    const work = stepsRowWith(window, seq);
    yield* promise(() => work.getByRole("button", { name: /^Worked for/u }).click());
    yield* promise(() => work.getByRole("button", { name: "read" }).waitFor());
    return work;
  });

const shown = (work: Locator) =>
  promise(() => work.locator("img").waitFor({ state: "attached", timeout: 10_000 }));

// The picture's natural size, the size it is drawn at, how wide the row is, whether the conversation
// scrolls sideways, and the colors at its corners from the top left to the bottom right.
const pictureIn = (work: Locator) =>
  promise(() =>
    work.locator("img").evaluate(async (element) => {
      const img = element as HTMLImageElement;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d");
      context?.drawImage(img, 0, 0);
      const color = (x: number, y: number) =>
        [...(context?.getImageData(x, y, 1, 1).data ?? [])].slice(0, 3).join(" ");
      const [right, bottom] = [img.naturalWidth - 2, img.naturalHeight - 2];
      const { width, height } = img.getBoundingClientRect();
      const scroller = img.closest('[aria-label="Conversation"]');
      return {
        natural: [img.naturalWidth, img.naturalHeight],
        drawn: [width, height],
        column: img.closest('[data-testid="conversation-ui/row"]')?.clientWidth ?? 0,
        fits: scroller !== null && scroller.scrollWidth <= scroller.clientWidth,
        corners: [color(1, 1), color(right, 1), color(1, bottom), color(right, bottom)],
      };
    }),
  );

const corners = ["255 0 0", "0 255 0", "0 0 255", "255 255 255"];

// Records in the page each object URL that is live and the height of each image's box at every
// change of the document.
const record = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const live = new Set<string>();
      const heights: Array<number> = [];
      globalThis.URL = class extends URL {
        static override createObjectURL(blob: Blob) {
          const url = super.createObjectURL(blob);
          live.add(url);
          return url;
        }
        static override revokeObjectURL(url: string) {
          super.revokeObjectURL(url);
          live.delete(url);
        }
      };
      new MutationObserver(() => {
        for (const box of document.querySelectorAll(
          '[data-testid="conversation-ui/row"] span[aria-busy]',
        ))
          heights.push(box.getBoundingClientRect().height);
      }).observe(document.body, { attributes: true, childList: true, subtree: true });
      Object.assign(globalThis, { recorded: { live, heights } });
    }),
  );

// How many object URLs are live, and the heights of the images' boxes since the last read.
const recorded = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const { live, heights } = (
        globalThis as unknown as { recorded: { live: Set<string>; heights: Array<number> } }
      ).recorded;
      return { live: live.size, heights: [...new Set(heights.splice(0))] };
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the images of a tool result in the desktop window", (it) => {
  it.effect(
    "shows the picture the model read once its row is opened, at its own size or as wide as the column, in a box that keeps its height, reads it once per opening and gives its object URL up on closing, while the page still loads no image from the web",
    () =>
      Effect.gen(function* () {
        const { home, calls } = yield* homeWithRead([
          [1568, 980],
          [40, 40],
        ]);
        const { window, sent } = yield* launch(home.home);
        yield* record(window);
        const now = recorded(window);
        const reads = () => sent.filter((each) => each === "Call pico/images/read").length;

        const big = yield* workOf(window, calls[0]);
        expect([reads(), (yield* now).live]).toStrictEqual([0, 0]);
        yield* click(big, "read");
        yield* shown(big);
        const picture = yield* pictureIn(big);
        expect(picture).toMatchObject({ natural: [1568, 980], fits: true, corners });
        const [width = 0, height = 0] = picture.drawn;
        expect(width).toBeLessThanOrEqual(picture.column);
        expect(width).toBeGreaterThan(picture.column * 0.8);
        expect(width / height).toBeCloseTo(1568 / 980, 1);
        expect((yield* now).heights).toStrictEqual([height]);
        expect(yield* promise(() => big.getByLabel("Result").innerText())).toBe(
          "PNG image, 1568x980",
        );

        const small = yield* workOf(window, calls[1]);
        yield* click(small, "read");
        yield* shown(small);
        expect(yield* pictureIn(small)).toMatchObject({
          natural: [40, 40],
          drawn: [40, 40],
          fits: true,
          corners,
        });
        expect([reads(), (yield* now).live]).toStrictEqual([2, 2]);

        yield* click(big, "read");
        yield* click(small, "read");
        yield* settled(now, ({ live }) => live === 0);

        // Port 9 of this machine, so a window that does load the image reaches nothing.
        const web = "https://127.0.0.1:9/p.png";
        yield* promise(() =>
          window.page.evaluate(async (src) => {
            const violations: Array<ReadonlyArray<string>> = [];
            Object.assign(globalThis, { violations });
            document.addEventListener("securitypolicyviolation", (event) =>
              violations.push([event.effectiveDirective, event.blockedURI]),
            );
            const image = new Image();
            await new Promise((ended) => {
              image.addEventListener("load", ended);
              image.addEventListener("error", ended);
              image.src = src;
            });
          }, web),
        );
        const violations = promise(() =>
          window.page.evaluate(
            () => (globalThis as unknown as { violations: ReadonlyArray<unknown> }).violations,
          ),
        );
        yield* settled(violations, (seen) => seen.length > 0);
        expect(yield* violations).toStrictEqual([["img-src", web]]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "waits for pico when the row is opened while it is away and shows the picture once it is back, says when the image's file is gone, and shows the result's text and one line in the picture's place once pico/images-ui is off",
    () =>
      Effect.gen(function* () {
        const { home, daemon, calls } = yield* homeWithRead([[40, 40]]);
        const { window } = yield* launch(home.home);
        const work = yield* workOf(window, calls[0]);
        // The row's content comes from pico after its work is opened, so pico stops only once it is there.
        yield* click(work, "read");
        yield* shown(work);
        yield* click(work, "read");
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* click(work, "read");
        const waiting = work.getByText("Image available when connected to pico");
        yield* promise(() => waiting.waitFor({ timeout: 5_000 }));

        const again = yield* startDaemon(home);
        yield* shown(work);
        expect(yield* pictureIn(work)).toMatchObject({ natural: [40, 40], corners });
        expect(yield* promise(() => waiting.count())).toBe(0);

        yield* click(work, "read");
        const folder = `${home.home}/data/@usepico/images/${s1}`;
        yield* promise(() => Bun.$`rm ${folder}/${{ raw: "*" }}`.quiet());
        yield* click(work, "read");
        const line = "The image could not be loaded: the image file is missing or damaged";
        yield* promise(() => work.getByText(line, { exact: true }).waitFor({ timeout: 5_000 }));

        yield* again.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const file = `${home.home}/user/pico.toml`;
        const off = '[plugins."@usepico/images-ui"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        const last = yield* startDaemon(home);
        expect(last.report).toMatch(/^@usepico\/images-ui .* off +disabled in pico\.toml$/mu);
        // The window mounts the tab again without the plugin, which closes the row.
        yield* promise(() =>
          work.getByRole("button", { name: "read" }).waitFor({ state: "detached" }),
        );
        yield* click(yield* workOf(window, calls[0]), "read");
        const missing = work.getByText("The image is not available", { exact: true });
        yield* promise(() => missing.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => work.getByLabel("Result").innerText())).toBe(
          "PNG image, 40x40",
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
