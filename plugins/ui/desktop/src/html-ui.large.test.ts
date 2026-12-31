// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appendFile, writeFile } from "node:fs/promises";
import { BuiltApp } from "../test/electron.ts";
import {
  boxOf,
  contentOf,
  drag,
  newSpace,
  openFromMenu,
  panel,
  panels,
  promise,
  resizedTo,
  settled,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  clickReceived,
  demo,
  recording,
  setup,
  restartWith,
  embedPlugin,
  tall,
} from "../test/html-ui-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("pico/html-ui in the desktop window", (it) => {
  it.effect(
    "open an html file rendered with its script run and its own html attributes, offer its source in the switcher, follow the file on disk keeping the scroll place, and open it as source once pico/html-ui is off",
    () =>
      Effect.gen(function* () {
        const { home, daemon, project, window, switcher, open, frame } = yield* setup();
        yield* open("page-html", "page.html");
        const page = frame("page.html");
        yield* promise(() => page.locator("h1").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => page.locator("h1").innerText())).toBe("Harbor tides");
        expect(yield* promise(() => page.locator("html").getAttribute("data-page"))).toBe("harbor");
        expect(yield* promise(() => page.locator("body").getAttribute("class"))).toBe("harbor");
        expect(
          (yield* boxOf(window.page.locator('iframe[title="page.html"]:not([inert])'))).height,
        ).toBeGreaterThan(300);
        yield* clickReceived(page.locator("#go"));
        yield* settled(
          promise(() => page.locator("#out").innerText()),
          (text) => text === "clicks: 1",
        );
        expect(yield* promise(() => switcher.getByRole("radio").allInnerTexts())).toStrictEqual([
          "pico/html-ui",
          "pico/files-ui",
        ]);
        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui" }).click());
        yield* promise(() =>
          window.page.getByText("<h1>Harbor tides</h1>").first().waitFor({ timeout: 10_000 }),
        );
        yield* promise(() => switcher.getByRole("radio", { name: "pico/html-ui" }).click());

        yield* Effect.promise(() => appendFile(`${project}/page.html`, "<!-- written -->"));
        yield* promise(() => page.locator("h1").waitFor());
        yield* Effect.promise(() =>
          writeFile(`${project}/page.html`, demo("Harbor tides, new version")),
        );
        yield* promise(() =>
          page
            .getByRole("heading", { name: "Harbor tides, new version" })
            .waitFor({ timeout: 40_000 }),
        );
        expect(yield* promise(() => page.locator("#out").innerText())).toBe("idle");

        yield* open("long-html", "long.html");
        const long = frame("long.html");
        yield* promise(() => long.locator("#tall").waitFor({ timeout: 20_000 }));
        const scrolled = () => long.locator("html").evaluate(() => scrollY);
        yield* promise(() => long.locator("#tall").evaluate(() => scrollTo(0, 900)));
        yield* settled(promise(scrolled), (top) => top === 900);
        yield* Effect.promise(() =>
          writeFile(`${project}/long.html`, tall(3000, "<p id=end>The end, changed</p>")),
        );
        yield* promise(() => long.getByText("The end, changed").waitFor({ timeout: 40_000 }));
        yield* settled(promise(scrolled), (top) => top === 900);

        const off = yield* restartWith(window, home, daemon, "@usepico/html-ui", false);
        yield* open("page-html", "page.html");
        yield* promise(() =>
          window.page
            .getByText("<h1>Harbor tides, new version</h1>")
            .first()
            .waitFor({ timeout: 30_000 }),
        );
        expect(yield* promise(() => switcher.count())).toBe(0);
        expect(yield* promise(() => window.page.locator("iframe").count())).toBe(0);
        expect(off.report).toMatch(/^@usepico\/html-ui +pico\/html-ui +off/mu);
      }).pipe(Effect.scoped),
    300_000,
  );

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

  it.effect(
    "give a page the window's colors in light and dark, follow the system appearance and a changed or added token without a reload, and let the page's own rules win",
    () =>
      Effect.gen(function* () {
        const { window, open, frame } = yield* setup();
        yield* open("themed-html", "themed.html");
        const page = frame("themed.html");
        yield* promise(() => page.locator("#p").waitFor({ timeout: 20_000 }));
        yield* promise(() => page.locator("body").evaluate(() => Reflect.set(window, "marker", 1)));
        const inFrame = (selector: string) =>
          promise(() =>
            page.locator(selector).evaluate((element) => {
              const style = getComputedStyle(element);
              return [style.color, style.backgroundColor, String(Reflect.get(window, "marker"))];
            }),
          );
        const inWindow = (css: string) =>
          promise(() =>
            window.page.evaluate((text) => {
              const probe = document.createElement("div");
              probe.style.cssText = text;
              document.body.append(probe);
              const style = getComputedStyle(probe);
              const answer = [style.color, style.backgroundColor];
              probe.remove();
              return answer;
            }, css),
          );
        const seen: Record<string, ReadonlyArray<string>> = {};
        for (const scheme of ["light", "dark"] as const) {
          yield* promise(() => window.page.emulateMedia({ colorScheme: scheme }));
          const want = yield* inWindow("color: var(--foreground); background: var(--card)");
          yield* settled(
            inFrame("body"),
            ([color, background]) => color === want[0] && background === want[1],
          );
          seen[scheme] = want;
          expect(
            yield* promise(() =>
              page
                .locator("body")
                .evaluate(async () => (await document.fonts.load("16px Onest")).length),
            ),
          ).toBe(1);
          expect((yield* inFrame("#own"))[1]).toBe("rgb(0, 255, 0)");
          const chart = (yield* inWindow("color: var(--chart-1)"))[0];
          expect((yield* inFrame("#chart"))[0]).toBe(chart);
          const [fromToken, fromColor] = yield* promise(() =>
            page.locator("body").evaluate(() => {
              const draw: () => ReadonlyArray<string> = Reflect.get(window, "draw");
              return draw();
            }),
          );
          expect(fromToken).toBe("#010203");
          const [red = "", green = "", blue = ""] = (chart ?? "").match(/\d+/gu) ?? [];
          expect(fromColor).toBe(`${red},${green},${blue},255`);
        }
        expect(seen["light"]).not.toStrictEqual(seen["dark"]);
        yield* promise(() =>
          window.page.evaluate(() => {
            document.documentElement.style.setProperty("--foreground", "rgb(255, 0, 0)");
            document.documentElement.style.setProperty("--acme-glow", "rgb(1, 2, 3)");
          }),
        );
        yield* settled(
          inFrame("#p"),
          ([color, , marker]) => color === "rgb(255, 0, 0)" && marker === "1",
        );
        expect((yield* inFrame("#added"))[0]).toBe("rgb(1, 2, 3)");
        const schemeInFrame = promise(() =>
          page.locator("html").evaluate((root) => getComputedStyle(root).colorScheme),
        );
        yield* promise(() =>
          window.page.evaluate(() =>
            document.documentElement.style.setProperty("color-scheme", "dark"),
          ),
        );
        yield* settled(schemeInFrame, (scheme) => scheme === "dark");
        expect((yield* inFrame("#p"))[2]).toBe("1");
        yield* promise(() =>
          window.page.evaluate(() => document.documentElement.style.removeProperty("color-scheme")),
        );
        yield* settled(schemeInFrame, (scheme) => scheme === "light dark");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "show a fragment and an empty file, and say that a file over a mebibyte is not shown while its source stays one click away",
    () =>
      Effect.gen(function* () {
        const { window, switcher, open, frame } = yield* setup();
        yield* open("Upper-HTML", "Upper.HTML");
        yield* promise(() => frame("Upper.HTML").locator("#upper").waitFor({ timeout: 20_000 }));
        yield* open("fragment-htm", "fragment.htm");
        yield* promise(() => frame("fragment.htm").locator("#frag").waitFor({ timeout: 20_000 }));
        yield* open("empty-html", "empty.html");
        yield* promise(() => frame("empty.html").locator("body").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => frame("empty.html").locator("body").innerText())).toBe("");
        yield* open("big-html", "big.html");
        yield* promise(() =>
          window.page
            .getByText("This page is 2 MiB, more than 1 MiB, so it is not shown.")
            .waitFor({ timeout: 30_000 }),
        );
        expect(yield* promise(() => window.page.locator("iframe").count())).toBe(0);
        expect(yield* promise(() => window.page.getByText(/^Showing the first/u).count())).toBe(0);
        expect(yield* promise(() => switcher.getByRole("radio").allInnerTexts())).toStrictEqual([
          "pico/html-ui",
          "pico/files-ui",
        ]);
        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui" }).click());
        yield* promise(() =>
          window.page.getByText("<!doctype html>").first().waitFor({ timeout: 30_000 }),
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draw HtmlView for another plugin in a paragraph: as tall as the paragraph of a short page, at most 2000 px and scrolling inside for a tall one, settled at 640 px for a page of vh units also while the window's width changes, still growing with a page that grows, and back after its tab moves to another Panel, with the Panel's sash still dragged across it",
    () =>
      Effect.gen(function* () {
        const { window, frame } = yield* setup("", {}, embedPlugin);
        yield* openFromMenu(window, 0, "me/embed/panel");
        const heightOf = (title: string) =>
          promise(() =>
            window.page
              .locator(`iframe[title="${title}"]:not([inert])`)
              .evaluate((element) => element.parentElement?.getBoundingClientRect().height ?? -1),
          );
        yield* promise(() => frame("short").locator("#short").waitFor({ timeout: 30_000 }));
        yield* promise(() => frame("tall").locator("#tall").waitFor({ timeout: 30_000 }));
        yield* promise(() => frame("vh").locator("#vh").waitFor({ timeout: 30_000 }));
        yield* promise(() => frame("grow").locator("#g").waitFor({ timeout: 30_000 }));
        const shortHeight = (yield* boxOf(frame("short").locator("#short"))).height;
        yield* settled(
          heightOf("short"),
          (height) => Math.abs(height - shortHeight) <= 1,
          "30 seconds",
        );
        expect(
          yield* promise(() =>
            window.page
              .locator('iframe[title="short"]')
              .evaluate((element) => element.closest("p") !== null),
          ),
        ).toBe(true);
        yield* settled(heightOf("tall"), (height) => height === 2000, "30 seconds");
        yield* promise(() =>
          frame("tall")
            .locator("body")
            .evaluate(() => scrollTo(0, 700)),
        );
        expect(
          yield* promise(() =>
            frame("tall")
              .locator("body")
              .evaluate(() => scrollY),
          ),
        ).toBe(700);
        yield* settled(heightOf("vh"), (height) => height > 600, "30 seconds");
        const settledVh = yield* heightOf("vh");
        expect(settledVh).toBe(640);
        yield* Effect.sleep("2 seconds");
        expect(yield* heightOf("vh")).toBe(640);
        for (let step = 0; step < 12; step++) {
          yield* resizedTo(window, 900 + step * 20, 600);
          yield* Effect.sleep("200 millis");
        }
        yield* Effect.sleep("2 seconds");
        expect(yield* heightOf("vh")).toBe(640);
        const small = yield* heightOf("grow");
        yield* promise(() =>
          frame("grow")
            .locator("#g")
            .evaluate((button) => (button as HTMLElement).click()),
        );
        yield* settled(heightOf("grow"), (height) => height >= small + 300, "30 seconds");
        yield* promise(() => frame("link").locator("#l").waitFor({ timeout: 30_000 }));
        yield* clickReceived(frame("link").locator("#l"));
        yield* Effect.sleep("2 seconds");
        expect(yield* window.opened).toStrictEqual(["https://example.com/a?b=1#c"]);

        const tab = tabIn(window, 0, "me/embed/panel");
        const target = yield* contentOf(window, 1);
        yield* drag(window, tab, {
          x: target.x + target.width / 2,
          y: target.y + target.height / 2,
        });
        yield* settled(panels(window), (shown) => shown[1]?.includes("me/embed/panel *") === true);
        yield* promise(() => frame("short").locator("#short").waitFor({ timeout: 30_000 }));
        yield* settled(
          heightOf("short"),
          (height) => Math.abs(height - shortHeight) <= 1,
          "30 seconds",
        );

        const sash = window.page.locator(".dv-sash").first();
        const sashAt = yield* boxOf(sash);
        const before = (yield* boxOf(panel(window, 0).locator(".dv-content-container"))).width;
        yield* promise(async () => {
          await window.page.mouse.move(sashAt.x + sashAt.width / 2, sashAt.y + sashAt.height / 2);
          await window.page.mouse.down();
          await window.page.mouse.move(sashAt.x - 160, sashAt.y + sashAt.height / 2, { steps: 20 });
          await window.page.mouse.up();
        });
        const after = (yield* boxOf(panel(window, 0).locator(".dv-content-container"))).width;
        expect(before - after).toBeGreaterThan(100);
      }).pipe(Effect.scoped),
    300_000,
  );
});
