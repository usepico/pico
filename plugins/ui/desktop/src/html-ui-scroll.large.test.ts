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

  for (const target of [0, 1500]) {
    it.effect(
      `show a new version still loading an image at ${target} when its reader scrolls the old page there meanwhile`,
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
          yield* promise(() =>
            long.locator("#tall").evaluate((_, top) => scrollTo(0, top), target),
          );
          yield* settled(promise(scrolled), (top) => top === target);
          yield* promise(() => long.locator("#new").waitFor({ timeout: 40_000 }));
          yield* settled(promise(scrolled), (top) => top === target);
        }).pipe(Effect.scoped),
      300_000,
    );
  }

  it.effect(
    "show a page at the place its reader had scrolled to when it comes back from a Space that was not shown, also when its file changed meanwhile",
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
        const back = () =>
          Effect.andThen(
            promise(() => window.page.locator(".pico-space-title").first().click()),
            Effect.sleep("1 second"),
          );
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* Effect.sleep("1 second");
        yield* newSpace(window);
        yield* settled(
          spaces(window),
          (each) => each.length === 2 && each[1]?.endsWith("*") === true,
        );
        yield* back();
        yield* settled(promise(scrolled), (top) => top === 900);

        yield* promise(() => window.page.locator(".pico-space-title").nth(1).click());
        yield* settled(spaces(window), (each) => each[1]?.endsWith("*") === true);
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* Effect.sleep("3 seconds");
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed again</p>")),
        );
        yield* Effect.sleep("3 seconds");
        yield* back();
        yield* promise(() => long.getByText("The end, changed again").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep a new version that took over while still loading where its reader scrolled it to, when its image arrives late",
    () =>
      Effect.gen(function* () {
        let answered = false;
        const images = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async () => {
            await Bun.sleep(16_000);
            answered = true;
            return new Response("", { status: 404 });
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
        yield* Effect.promise(() =>
          writeFile(
            `${project}/long.html`,
            tall(
              3000,
              `<p id=new>The end, changed</p><img src="http://127.0.0.1:${images.port}/late">`,
            ),
          ),
        );
        yield* promise(() => long.locator("#new").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 400)));
        yield* settled(promise(scrolled), (top) => top === 400);
        yield* settled(
          Effect.sync(() => answered),
          (done) => done,
          "40 seconds",
        );
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(scrolled)).toBe(400);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a new version of a page that scrolls smoothly at the place its reader had scrolled to",
    () =>
      Effect.gen(function* () {
        const { project, open, frame } = yield* setup();
        const smooth = "<style>html{scroll-behavior:smooth}</style>";
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, `<p id=end>The end</p>${smooth}`)),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, `<p id=new>The end, changed</p>${smooth}`)),
        );
        yield* promise(() => long.locator("#new").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(scrolled)).toBe(900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a new version of a page with an image of no set height above the reader's place at that place, also after the image has arrived",
    () =>
      Effect.gen(function* () {
        const images = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async () => {
            await Bun.sleep(3000);
            return new Response(
              '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="600"/>',
              {
                headers: { "content-type": "image/svg+xml", "cache-control": "no-store" },
              },
            );
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => void images.stop(true)));
        const { project, open, frame } = yield* setup();
        const page = (text: string) =>
          `<img src="http://127.0.0.1:${images.port}/top.svg">${tall(3000, `<p id=end>${text}</p>`)}`;
        yield* Effect.promise(() => writeFile(`${project}/long.html`, page("The end")));
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* settled(
          promise(() => long.locator("img").evaluate((image: HTMLImageElement) => image.height)),
          (height) => height === 600,
        );
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() => writeFile(`${project}/long.html`, page("The end, changed")));
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(scrolled)).toBe(900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "leave a page that scrolls itself when it loads where it scrolled to",
    () =>
      Effect.gen(function* () {
        const { project, open, frame } = yield* setup();
        yield* Effect.promise(() =>
          writeFile(
            `${project}/long.html`,
            tall(
              3000,
              "<p id=end>The end</p><script>addEventListener('load', () => scrollTo(0, 500));</script>",
            ),
          ),
        );
        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#end").waitFor({ timeout: 20_000 }));
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(() => long.locator("html").evaluate(() => scrollY))).toBe(500);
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
