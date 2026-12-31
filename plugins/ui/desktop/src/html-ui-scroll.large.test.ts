// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeFile } from "node:fs/promises";
import { BuiltApp } from "../test/electron.ts";
import { newSpace, promise, settled, spaces } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { recording, setup, tall } from "../test/html-ui-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("pico/html-ui scroll place in the desktop window", (it) => {
  it.effect(
    "show a new version of a page at the place its reader had scrolled to, also when the old page has not reported that place yet",
    () =>
      Effect.gen(function* () {
        const { project, open, frame } = yield* setup();
        const slowReports =
          "<script>window.requestAnimationFrame = (run) => setTimeout(run, 20_000);</script>";
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, `<p id=end>The end</p>${slowReports}`)),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a new version of a page at the place its reader had scrolled to, also when its frame has no size when it takes over",
    () =>
      Effect.gen(function* () {
        const { project, window, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end</p>")),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
        );
        const frames = window.page.locator('iframe[title="long.html"]');
        yield* promise(() => frames.evaluate((old) => old.setAttribute("data-old", "")));
        const hidden = yield* promise(() =>
          window.page.addStyleTag({
            content: "iframe:not([data-old]) { display: none !important }",
          }),
        );
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* settled(
          promise(() => frames.and(window.page.locator(":not([data-old]):not([inert])")).count()),
          (count) => count === 1,
          "40 seconds",
        );
        yield* promise(() => hidden.evaluate((style) => (style as Element).remove()));
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a new version still loading an image at 0 when its reader scrolls the old page there meanwhile",
    () =>
      Effect.gen(function* () {
        const { evil } = yield* recording;
        const { project, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end</p>")),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() =>
          writeFile(
            `${project}/long.html`,
            tall(3000, `<p id=new>The end, changed</p><img src="${evil.http}/slow.png">`),
          ),
        );
        yield* Effect.sleep("2 seconds");
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 0)));
        yield* settled(promise(scrolled), (top) => top === 0);
        yield* promise(() => long.locator("#new").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a page at the place its reader had scrolled to when its file changed while its Space was not shown and the frame there reported the top meanwhile",
    () =>
      Effect.gen(function* () {
        const { project, window, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end</p>")),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* Effect.sleep("500 millis");
        yield* promise(() =>
          window.page.evaluate(() => {
            const tops: Array<number> = [];
            Reflect.set(window, "reported", tops);
            addEventListener("message", ({ data }) => {
              if (data?.kind === "scroll") tops.push(data.top);
            });
          }),
        );
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(
          promise(() => window.page.evaluate(() => Reflect.get(window, "reported"))),
          (tops) => Array.isArray(tops) && tops.includes(900),
        );
        yield* newSpace(window);
        yield* settled(
          spaces(window),
          (each) => each.length === 2 && each[1]?.endsWith("*") === true,
        );
        const space = (index: number) =>
          Effect.andThen(
            promise(() => window.page.locator(".pico-space-title").nth(index).click()),
            settled(spaces(window), (each) => each[index]?.endsWith("*") === true),
          );
        yield* space(0);
        yield* promise(() =>
          long.locator("#tall").evaluate(() => {
            const held: Array<FrameRequestCallback> = [];
            self.requestAnimationFrame = (run) => held.push(run);
            Reflect.set(self, "held", held);
            Object.defineProperty(self, "scrollY", {
              get: () => (document.documentElement.getClientRects().length === 0 ? 0 : 900),
            });
            scrollTo(0, 901);
            scrollTo(0, 900);
          }),
        );
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
        );
        yield* space(1);
        yield* promise(() =>
          long.locator("#tall").evaluate(() => {
            for (const run of Reflect.get(self, "held") as Array<FrameRequestCallback>) run(0);
          }),
        );
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* Effect.sleep("5 seconds");
        yield* space(0);
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep a new version that took over while still loading where its reader scrolled it to, when its image arrives late and its own scroll report is not sent yet",
    () =>
      Effect.gen(function* () {
        let requested = false;
        let release = () => {};
        const arrives = new Promise<void>((resolve) => (release = resolve));
        const images = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          idleTimeout: 0,
          fetch: async () => {
            requested = true;
            await arrives;
            return new Response(
              '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="600"/>',
              { headers: { "content-type": "image/svg+xml", "cache-control": "no-store" } },
            );
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => void images.stop(true)));
        const { project, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end</p>")),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("1 second");
        const slowReports =
          "<script>window.requestAnimationFrame = (run) => setTimeout(run, 60_000);</script>";
        yield* Effect.promise(() =>
          writeFile(
            `${project}/long.html`,
            tall(
              3000,
              `${slowReports}<p id=new>The end, changed</p><img src="http://127.0.0.1:${images.port}/late">`,
            ),
          ),
        );
        yield* promise(() => long.locator("#new").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);
        const pending = () =>
          long.locator("img").evaluate((image: HTMLImageElement) => !image.complete);
        expect(requested).toBe(true);
        expect(yield* promise(pending)).toBe(true);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 400)));
        yield* settled(promise(scrolled), (top) => top === 400);
        expect(yield* promise(pending)).toBe(true);
        release();
        yield* settled(
          promise(() =>
            long.locator("img").evaluate((image: HTMLImageElement) => image.naturalHeight),
          ),
          (height) => height === 600,
        );
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(scrolled)).toBe(400);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a page that scrolls smoothly at the place its reader had scrolled to when its frame loads again with an image pending",
    () =>
      Effect.gen(function* () {
        const images = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async () => {
            await Bun.sleep(100);
            return new Response("", { status: 404, headers: { "cache-control": "no-store" } });
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => void images.stop(true)));
        const { project, window, open, frame } = yield* setup();
        const smooth = "<style>html{scroll-behavior:smooth}</style>";
        yield* Effect.promise(() =>
          writeFile(
            `${project}/long.html`,
            tall(
              3000,
              `<p id=end>The end</p>${smooth}<img src="http://127.0.0.1:${images.port}/late">`,
            ),
          ),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("1 second");
        yield* promise(() =>
          window.page
            .locator('iframe[title="long.html"]:not([inert])')
            .evaluate((element: HTMLIFrameElement) => element.setAttribute("src", element.src)),
        );
        yield* Effect.sleep("4 seconds");
        expect(yield* promise(scrolled)).toBe(900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "leave a page that scrolls itself when it loads where it scrolled to, also in a new version while its reader is at the top",
    () =>
      Effect.gen(function* () {
        const { project, open, frame } = yield* setup();
        const page = (text: string) =>
          tall(
            3000,
            `<p id=end>${text}</p><script>const go = () => { if (innerHeight > 0) scrollTo(0, 500); }; addEventListener('load', go); addEventListener('resize', go);</script>`,
          );
        yield* Effect.promise(() => writeFile(`${project}/long.html`, page("The end")));
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* settled(promise(scrolled), (top) => top === 500);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 0)));
        yield* settled(promise(scrolled), (top) => top === 0);
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() => writeFile(`${project}/long.html`, page("The end, changed")));
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 500);
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(scrolled)).toBe(500);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a new version at the place last reported when the old page is too busy to answer for the next 25 seconds",
    () =>
      Effect.gen(function* () {
        const { project, window, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end</p>")),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* Effect.sleep("1 second");
        yield* promise(() =>
          window.page
            .locator('iframe[title="long.html"]')
            .evaluate((old) => old.setAttribute("data-old", "")),
        );
        yield* promise(() =>
          long.locator("#tall").evaluate(() => {
            // @effect-diagnostics-next-line globalTimers:off -- runs in the page
            setTimeout(() => {
              for (const until = performance.now() + 25_000; performance.now() < until;);
            }, 0);
          }),
        );
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* settled(
          promise(() => window.page.locator('iframe[title="long.html"][data-old]').count()),
          (count) => count === 0,
          "20 seconds",
        );
        yield* settled(
          promise(() => long.locator("html").evaluate(() => scrollY)),
          (top) => top === 900,
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );
});
