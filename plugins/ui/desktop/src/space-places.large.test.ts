import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Page } from "playwright";
import { BuiltApp, pixelOf, shownOnLinux } from "../test/electron.ts";
import { boxOf, newSpace, promise, settled } from "../test/layout-window.ts";
import { FirstParty, saying, scriptOn } from "../test/pico.ts";
import { setup } from "../test/html-ui-window.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S1";
const conversation = 'section[aria-label^="Session "] [aria-label="Conversation"]';

const spaceTitle = (page: Page, n: number) =>
  page.locator(".pico-space-title", { hasText: new RegExp(`^Space ${n}$`, "u") });

const strayStyle = `
  [data-stray] { position: fixed; left: 300px; width: 90px; height: 30px; border: 0; background: rgb(255, 0, 0); z-index: 99999; margin: 0; padding: 0; }
  button:not(:disabled)[data-stray=sheet] { visibility: visible !important; }
  [data-stray=pseudo]::before { content: ""; position: fixed; left: 450px; top: 100px; width: 90px; height: 30px; background: rgb(255, 0, 0); visibility: visible; }
  [data-stray=pseudo] { background: none; }
  [data-stray=slow] { visibility: visible; transition: visibility 5s; }
  [data-stray=popover], [data-stray=slowpop] { inset: auto; visibility: visible; }
  [data-stray=slowpop] { transition: visibility 5s; }
  [data-stray=fadepop] { inset: auto; visibility: visible; transition: display 5s allow-discrete, overlay 5s allow-discrete; }
  [data-stray=forced] { inset: auto; visibility: visible !important; }
  dialog[data-stray] { inset: auto; left: 300px; }
  dialog[data-stray]::backdrop { background: transparent; }
  dialog[data-stray=modal] { transition: display 5s allow-discrete, overlay 5s allow-discrete; }
  dialog[data-stray=modal]::backdrop { background: rgb(255, 0, 0); transition: display 5s allow-discrete, overlay 5s allow-discrete; }`;

// Space 1 is shown with a plain child and the stray styles; Space 2 exists and is not shown.
const spaceOneShown = Effect.gen(function* () {
  const { window } = yield* setup();
  const { page } = window;
  yield* shownOnLinux(window);
  yield* newSpace(window);
  yield* promise(() => spaceTitle(page, 1).click());
  yield* Effect.sleep("500 millis");
  yield* promise(() =>
    page.evaluate((style) => {
      const sheet = document.createElement("style");
      sheet.textContent = style;
      document.head.append(sheet);
      const plain = document.createElement("div");
      plain.id = "plain";
      document.querySelector(".pico-space-dock:not([hidden])")?.append(plain);
    }, strayStyle),
  );
  return page;
});

const showSpaceTwo = (page: Page) =>
  Effect.gen(function* () {
    // A modal open in the shown Space blocks pointer clicks, so the title is clicked in the page.
    yield* promise(() =>
      spaceTitle(page, 2).evaluate((title) =>
        title.dispatchEvent(new MouseEvent("click", { bubbles: true })),
      ),
    );
    yield* Effect.sleep("500 millis");
  });

const strayAt = (page: Page, name: string) =>
  page.evaluate((name) => {
    if (name === "pseudo") return { x: 450, y: 100, width: 90, height: 30 };
    const box = document
      .querySelector<HTMLElement>(`[data-stray=${name}]`)
      ?.getBoundingClientRect();
    if (box === undefined) throw new Error(`no ${name}`);
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }, name);

const paintsRed = (page: Page, names: ReadonlyArray<string>) =>
  promise(async () => {
    const found: Record<string, boolean> = {};
    for (const name of names) {
      const at = await strayAt(page, name);
      const [red, green, blue] = pixelOf(
        await page.screenshot({
          clip: { x: Math.floor(at.x + 3), y: Math.floor(at.y + 3), width: 1, height: 1 },
        }),
      );
      found[name] = red === 255 && green === 0 && blue === 0;
    }
    return found;
  });

const backdropPainted = (page: Page) =>
  promise(async () => {
    const [red, green, blue] = pixelOf(
      await page.screenshot({ clip: { x: 5, y: 5, width: 1, height: 1 } }),
    );
    return red === 255 && green === 0 && blue === 0;
  });

const expectPaint = (page: Page, names: ReadonlyArray<string>, painted: boolean) =>
  Effect.gen(function* () {
    expect(yield* paintsRed(page, names)).toEqual(
      Object.fromEntries(names.map((name) => [name, painted])),
    );
  });

// No stray element takes a click, a Tab stop or a place in the accessibility tree, and a plain child is not shown.
const expectNothingReachable = (page: Page, names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    for (const name of names) {
      const at = yield* promise(() => strayAt(page, name));
      const hit = yield* promise(() =>
        page.evaluate(
          ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest("[data-stray]") !== null,
          [at.x + at.width / 2, at.y + at.height / 2],
        ),
      );
      if (hit) reached.push(name);
    }
    expect(reached).toEqual([]);
    expect(
      yield* promise(() =>
        page.evaluate(() =>
          document.getElementById("plain")?.checkVisibility({ visibilityProperty: true }),
        ),
      ),
    ).toBe(false);

    yield* promise(() => spaceTitle(page, 1).focus());
    const tabbed: Array<string> = [];
    for (let press = 0; press < 40; press++) {
      yield* promise(() => page.keyboard.press("Tab"));
      const stray = yield* promise(() =>
        page.evaluate(() => document.activeElement?.closest(".pico-space-dock[hidden]") !== null),
      );
      if (stray) tabbed.push(String(press));
    }
    expect(tabbed).toEqual([]);

    const tree = yield* promise(async () => {
      const cdp = await page.context().newCDPSession(page);
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      return nodes
        .filter((node) => !node.ignored && String(node.name?.value ?? "").startsWith("Stray"))
        .map((node) => String(node.name?.value));
    });
    expect(tree).toEqual([]);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a Space that is not shown in the desktop window", (it) => {
  it.effect(
    "keeps a conversation scrolled up where it was, for a Space made after the scroll and for one that existed",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* setup();
        yield* shownOnLinux(window);
        const { page } = window;
        const script = yield* scriptOn(home.home);
        for (let turn = 0; turn < 6; turn++) {
          const paragraphs = Array.from({ length: 30 }, (_, n) => `Paragraph ${turn}.${n}`);
          yield* script("pico/loop/send", {
            session,
            id: `01KDVDNAZ9GMVY4WD7SY5WZ${String(turn).padStart(3, "0")}`,
            text: saying(paragraphs.join("\n\n")),
          });
        }
        const scroller = page.locator(conversation);
        const top = () => scroller.evaluate((element) => Math.round(element.scrollTop));
        const height = promise(() => scroller.evaluate((element) => element.scrollHeight));
        yield* settled(
          Effect.map(
            Effect.all([height, Effect.sleep("1 second").pipe(Effect.andThen(height))]),
            ([before, after]) => (before > 10_000 && before === after ? after : 0),
          ),
          (settledHeight) => settledHeight > 10_000,
          "30 seconds",
        );
        const box = yield* boxOf(scroller);
        yield* promise(() => page.mouse.move(box.x + box.width / 2, box.y + box.height / 2));
        for (let step = 0; step < 9; step++) yield* promise(() => page.mouse.wheel(0, -100));
        yield* settled(promise(top), (place) => place === -900);

        yield* newSpace(window);
        yield* promise(() => spaceTitle(page, 1).click());
        yield* settled(promise(top), (place) => place === -900);

        yield* promise(() => spaceTitle(page, 2).click());
        yield* promise(() => spaceTitle(page, 1).click());
        yield* Effect.sleep("1 second");
        expect(yield* promise(top)).toBe(-900);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps an HTML page scrolled down where it was through three visits to another Space",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup();
        yield* shownOnLinux(window);
        const { page } = window;
        yield* open("long-html", "long.html");
        const frame = page.frameLocator('iframe[title="long.html"]:not([inert])');
        const place = () => frame.locator("html").evaluate(() => Math.round(scrollY));
        yield* Effect.sleep("1500 millis");
        const box = yield* boxOf(page.locator('iframe[title="long.html"]:not([inert])'));
        const places: Array<number> = [];
        for (let visit = 0; visit < 3; visit++) {
          yield* promise(() => page.mouse.move(box.x + box.width / 2, box.y + box.height / 2));
          yield* promise(() => frame.locator("html").evaluate(() => scrollTo(0, 0)));
          yield* Effect.sleep("400 millis");
          for (let step = 0; step < 9; step++) {
            yield* promise(() => page.mouse.wheel(0, 100));
            yield* Effect.sleep("60 millis");
          }
          yield* settled(promise(place), (at) => at === 900);
          yield* newSpace(window);
          yield* Effect.sleep("500 millis");
          yield* promise(() => spaceTitle(page, 1).click());
          yield* Effect.sleep("1 second");
          places.push(yield* promise(place));
        }
        expect(places).toEqual([900, 900, 900]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows nothing of its tabs, takes no click or Tab for them and leaves them out of the accessibility tree, whatever they set",
    () =>
      Effect.gen(function* () {
        const page = yield* spaceOneShown;
        const names = [
          "inline",
          "sheet",
          "pseudo",
          "shadow",
          "slow",
          "popover",
          "slowpop",
          "forced",
          "fadepop",
        ];
        yield* promise(() =>
          page.evaluate((names) => {
            const make = (name: string, tag = "button") => {
              const element = document.createElement(tag);
              element.dataset["stray"] = name;
              element.textContent = `Stray ${name}`;
              element.style.top = `${100 + names.indexOf(name) * 50}px`;
              return element;
            };
            const inline = make("inline");
            inline.style.setProperty("visibility", "visible", "important");
            const pseudo = make("pseudo");
            pseudo.style.top = "100px";
            pseudo.style.left = "10px";
            const host = make("shadow", "div");
            host.attachShadow({ mode: "open" }).innerHTML =
              '<button aria-label="Stray shadow" style="all: unset; display: block; width: 90px; height: 30px; background: rgb(255, 0, 0); visibility: visible !important"></button>';
            const popovers = ["popover", "slowpop", "forced", "fadepop"].map((name) => {
              const popover = make(name, "div");
              popover.popover = "manual";
              return popover;
            });
            document
              .querySelector(".pico-space-dock:not([hidden])")
              ?.append(inline, make("sheet"), pseudo, host, make("slow"), ...popovers);
            for (const popover of popovers) popover.showPopover();
          }, names),
        );
        yield* expectPaint(page, names, true);
        yield* showSpaceTwo(page);
        yield* expectPaint(page, names, false);
        yield* expectNothingReachable(page, names);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows nothing of a modal dialog it left open or opened late",
    () =>
      Effect.gen(function* () {
        const page = yield* spaceOneShown;
        const dialogIn = (dock: string, name: string, top: number) =>
          promise(() =>
            page.evaluate(
              ([dock, name, top]) => {
                const dialog = document.createElement("dialog");
                dialog.dataset["stray"] = name;
                dialog.style.top = `${top}px`;
                dialog.textContent = `Stray ${name}`;
                document.querySelector(dock ?? "")?.append(dialog);
                dialog.showModal();
              },
              [dock, name, String(top)] as const,
            ),
          );
        yield* dialogIn(".pico-space-dock:not([hidden])", "modal", 100);
        yield* expectPaint(page, ["modal"], true);
        expect(yield* backdropPainted(page)).toBe(true);
        yield* showSpaceTwo(page);
        expect(yield* backdropPainted(page)).toBe(false);
        yield* dialogIn(".pico-space-dock[hidden]", "late", 550);
        yield* Effect.sleep("500 millis");
        yield* expectPaint(page, ["modal", "late"], false);
        yield* expectNothingReachable(page, ["modal", "late"]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
