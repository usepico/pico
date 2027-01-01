import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, pixelOf, shownOnLinux } from "../test/electron.ts";
import { boxOf, newSpace, promise, settled } from "../test/layout-window.ts";
import { FirstParty, saying, scriptOn } from "../test/pico.ts";
import { setup } from "../test/html-ui-window.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S1";
const conversation = 'section[aria-label^="Session "] [aria-label="Conversation"]';

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a Space that is not shown in the desktop window", (it) => {
  it.effect(
    "keeps a conversation scrolled up where it was, for a Space made after the scroll and for one that existed",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* setup();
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
        yield* promise(() => page.locator(".pico-space-title").first().click());
        yield* settled(promise(top), (place) => place === -900);

        yield* promise(() => page.locator(".pico-space-title").nth(1).click());
        yield* promise(() => page.locator(".pico-space-title").first().click());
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
          yield* promise(() => page.locator(".pico-space-title").first().click());
          yield* Effect.sleep("1 second");
          places.push(yield* promise(place));
        }
        expect(places).toEqual([900, 900, 900]);
      }).pipe(Effect.scoped),
    300_000,
  );

  for (const modals of [false, true])
    it.effect(
      modals
        ? "shows nothing of a modal dialog it left open or opened late"
        : "shows nothing of its tabs, takes no click or Tab for them and leaves them out of the accessibility tree, whatever they set",
      () =>
        Effect.gen(function* () {
          const { window } = yield* setup();
          const { page } = window;
          yield* shownOnLinux(window);
          yield* newSpace(window);
          yield* promise(() => page.locator(".pico-space-title").first().click());
          yield* Effect.sleep("500 millis");
          const names = modals
            ? ["modal"]
            : ["inline", "sheet", "pseudo", "shadow", "slow", "popover", "slowpop", "forced"];
          const late = modals ? ["late"] : [];
          yield* promise(() =>
            page.evaluate(
              ([names, modals]) => {
                const dock = document.querySelector(".pico-space-dock:not([hidden])");
                if (dock === null) throw new Error("no Space is shown");
                const style = document.createElement("style");
                style.textContent = `
              [data-stray] { position: fixed; left: 300px; width: 90px; height: 30px; border: 0; background: rgb(255, 0, 0); z-index: 99999; margin: 0; padding: 0; }
              button:not(:disabled)[data-stray=sheet] { visibility: visible !important; }
              [data-stray=pseudo]::before { content: ""; position: fixed; left: 450px; top: 100px; width: 90px; height: 30px; background: rgb(255, 0, 0); visibility: visible; }
              [data-stray=pseudo] { background: none; }
              [data-stray=slow] { visibility: visible; transition: visibility 5s; }
              [data-stray=popover], [data-stray=slowpop] { inset: auto; visibility: visible; }
              [data-stray=slowpop] { transition: visibility 5s; }
              [data-stray=forced] { inset: auto; visibility: visible !important; }
              dialog[data-stray] { inset: auto; left: 300px; }
              dialog[data-stray]::backdrop { background: transparent; }`;
                document.head.append(style);
                const make = (name: string, tag = "button") => {
                  const element = document.createElement(tag);
                  element.dataset["stray"] = name;
                  element.textContent = `Stray ${name}`;
                  element.style.top = `${100 + [...names, "late"].indexOf(name) * 50}px`;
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
                const popover = make("popover", "div");
                popover.popover = "manual";
                const slowpop = make("slowpop", "div");
                slowpop.popover = "manual";
                const forced = make("forced", "div");
                forced.popover = "manual";
                const plain = document.createElement("div");
                plain.id = "plain";
                dock.append(plain);
                const modal = make("modal", "dialog") as HTMLDialogElement;
                if (modals) {
                  dock.append(modal);
                  modal.showModal();
                  return;
                }
                dock.append(
                  inline,
                  make("sheet"),
                  pseudo,
                  host,
                  make("slow"),
                  popover,
                  slowpop,
                  forced,
                );

                popover.showPopover();
                slowpop.showPopover();
                forced.showPopover();
              },
              [names, modals] as const,
            ),
          );
          const paints = (which: ReadonlyArray<string>) =>
            promise(async () => {
              const found: Record<string, boolean> = {};
              for (const name of which) {
                const at = await page.evaluate((name) => {
                  const element = document.querySelector<HTMLElement>(`[data-stray=${name}]`);
                  if (element === null) throw new Error(`no ${name}`);
                  const box =
                    name === "pseudo"
                      ? { x: 450, y: 100, width: 90, height: 30 }
                      : element.getBoundingClientRect();
                  return { x: box.x + 3, y: box.y + 3 };
                }, name);
                const [red, green, blue] = pixelOf(
                  await page.screenshot({
                    clip: { x: Math.floor(at.x), y: Math.floor(at.y), width: 1, height: 1 },
                  }),
                );
                found[name] = red === 255 && green === 0 && blue === 0;
              }
              return found;
            });
          expect(yield* paints(names)).toEqual(
            Object.fromEntries(names.map((name) => [name, true])),
          );
          yield* promise(() =>
            page.evaluate(() =>
              document.querySelectorAll<HTMLElement>(".pico-space-title")[1]?.click(),
            ),
          );
          yield* Effect.sleep("500 millis");
          if (modals)
            yield* promise(() =>
              page.evaluate(() => {
                const dock = document.querySelector(".pico-space-dock[hidden]");
                const dialog = document.createElement("dialog");
                dialog.dataset["stray"] = "late";
                dialog.style.top = "550px";
                dialog.innerHTML = "<button>Stray late button</button>";
                dock?.append(dialog);
                dialog.showModal();
              }),
            );
          yield* Effect.sleep("500 millis");
          const all = [...names, ...late];
          expect(yield* paints(all)).toEqual(Object.fromEntries(all.map((name) => [name, false])));

          const reached = yield* promise(() =>
            page.evaluate((names) => {
              const found: Array<string> = [];
              for (const name of names) {
                const element = document.querySelector<HTMLElement>(`[data-stray=${name}]`);
                const box =
                  name === "pseudo"
                    ? { left: 450, top: 100, width: 90, height: 30 }
                    : element?.getBoundingClientRect();
                if (box === undefined) continue;
                const hit = document.elementFromPoint(
                  box.left + box.width / 2,
                  box.top + box.height / 2,
                );
                if (hit?.closest("[data-stray]") !== null) found.push(name);
              }
              return found;
            }, all),
          );
          expect(reached).toEqual([]);
          expect(
            yield* promise(() =>
              page.evaluate(() =>
                document.getElementById("plain")?.checkVisibility({ visibilityProperty: true }),
              ),
            ),
          ).toBe(false);

          yield* promise(() => page.locator(".pico-space-title").first().focus());
          const tabbed: Array<string> = [];
          for (let press = 0; press < 40; press++) {
            yield* promise(() => page.keyboard.press("Tab"));
            const stray = yield* promise(() =>
              page.evaluate(
                () => document.activeElement?.closest(".pico-space-dock[hidden]") !== null,
              ),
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
        }).pipe(Effect.scoped),
      300_000,
    );
});
