// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeFile } from "node:fs/promises";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { panelWith } from "../test/panel-with.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { storedRows } from "../test/stored-places.ts";
import {
  body,
  frame,
  kinds,
  lines,
  replyShowing,
  scrolledTo,
  setup,
  tabTitled,
  topOf,
  viewOf,
  wheelBy,
} from "../test/tab-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab that shows a file in the desktop window", (it) => {
  it.effect(
    "comes back where its reader left it after a reload, for text, markdown and an HTML page",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        for (const [link, title] of kinds) {
          yield* open(
            window,
            link === "harbor.txt" ? "log" : link === "notes.md" ? "notes" : link,
            title,
          );
          yield* wheelBy(window, title, 900);
          yield* settled(topOf(window, title), (top) => top > 500, "20 seconds");
        }
        const before: Record<string, number> = {};
        for (const [, title] of kinds) {
          yield* promise(() => tabTitled(window, title).click());
          before[title] = yield* topOf(window, title);
        }
        yield* Effect.sleep("1 second");
        yield* reload(window);
        for (const [, title] of kinds) {
          yield* promise(() => tabTitled(window, title).click());
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, before[title] ?? -1);
        }
        expect(before["harbor.txt"]).toBeGreaterThan(500);
      }).pipe(Effect.scoped),
    400_000,
  );

  const linkOf = (title: string) =>
    title === "harbor.txt" ? "log" : title === "notes.md" ? "notes" : "page-a";

  const scrollAll = (
    window: Window,
    open: (w: Window, l: string, t: string) => Effect.Effect<void, unknown, never>,
  ) =>
    Effect.gen(function* () {
      const places: Record<string, number> = {};
      for (const [, title] of kinds) {
        yield* open(window, linkOf(title), title);
        yield* wheelBy(window, title, 900);
        yield* settled(topOf(window, title), (top) => top > 500, "20 seconds");
        places[title] = yield* topOf(window, title);
      }
      return places;
    });

  const allAt = (window: Window, places: Record<string, number>) =>
    Effect.gen(function* () {
      for (const [, title] of kinds) {
        yield* promise(() => tabTitled(window, title).click());
        yield* promise(() => viewOf(window, title).ready());
        yield* scrolledTo(window, title, places[title] ?? -1);
      }
    });

  it.effect(
    "comes back where its reader left it after the app quit and started again on the same data",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, userData } = yield* setup;
        const places = yield* scrollAll(window, open);
        yield* quit(window);
        const rows = yield* storedRows(userData);
        expect(rows.length).toBeGreaterThanOrEqual(3);
        const again = yield* launch();
        yield* settled(panels(again), (shown) => shown.length === 2);
        yield* allAt(again, places);
      }).pipe(Effect.scoped),
    400_000,
  );

  // The reload comes right after a wheel, while the place is still on its way. The test records where the
  // scroller stood and when the wheel came, and when the window unloaded. Text is read in the window's
  // beforeunload handler. An HTML page cannot be read from outside its frame, so its place is the one the frame
  // saw when it reached the wheel's target. A round counts only when the unload came within 50 ms of the wheel,
  // and a counted round must restore the place it recorded within 2 px.
  it.effect(
    "keeps the place the scroller stood at when the window reloads right after a wheel, for text and for an HTML page",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        for (const [link, title] of [
          ["log", "harbor.txt"],
          ["page-a", "a.html"],
        ] as const) {
          yield* open(window, link, title);
          const rounds: Array<{ before: number; gap: number; after: number }> = [];
          for (let round = 0; round < 6; round++) {
            yield* wheelBy(window, title, -10000);
            yield* Effect.sleep("500 millis");
            yield* promise(() =>
              window.page.evaluate((html) => {
                let wheel = 0;
                document.addEventListener(
                  "wheel",
                  () => {
                    wheel = performance.timeOrigin + performance.now();
                  },
                  { capture: true },
                );
                globalThis.addEventListener(
                  "beforeunload",
                  () => {
                    const region = document.querySelector<HTMLElement>(
                      '[role=region][tabindex="0"]',
                    );
                    sessionStorage.setItem(
                      "unloaded",
                      JSON.stringify({
                        at: performance.timeOrigin + performance.now(),
                        wheel,
                        top: html ? null : (region?.scrollTop ?? null),
                      }),
                    );
                  },
                  { once: true },
                );
              }, title === "a.html"),
            );
            const html = title === "a.html";
            if (html)
              yield* promise(() =>
                frame(window, title)
                  .locator("html")
                  .evaluate(() =>
                    addEventListener(
                      "wheel",
                      () =>
                        Reflect.set(window, "wheelAt", performance.timeOrigin + performance.now()),
                      { capture: true },
                    ),
                  ),
              );
            yield* wheelBy(window, title, 900);
            const reached = yield* promise(() =>
              (html
                ? frame(window, title).locator("html")
                : viewOf(window, title).wheelAt()
              ).evaluate(
                (each) =>
                  new Promise<{ top: number; wheel: number | null }>((resolve) => {
                    const top = () => (each instanceof HTMLHtmlElement ? scrollY : each.scrollTop);
                    const look = () =>
                      top() >= 800
                        ? resolve({ top: top(), wheel: Reflect.get(window, "wheelAt") ?? null })
                        : requestAnimationFrame(look);
                    look();
                  }),
              ),
            );
            yield* Effect.promise(() => window.page.reload());
            yield* settled(panels(window), (shown) => shown.length === 2);
            yield* promise(() => tabTitled(window, title).click());
            yield* promise(() => viewOf(window, title).ready());
            yield* Effect.sleep("800 millis");
            const unloaded = JSON.parse(
              yield* promise(() =>
                window.page.evaluate(() => sessionStorage.getItem("unloaded") ?? "{}"),
              ),
            ) as { at?: number; wheel?: number; top: number | null };
            const after = yield* topOf(window, title);
            rounds.push({
              before: unloaded.top ?? reached.top,
              gap:
                (unloaded.at ?? Number.POSITIVE_INFINITY) - (reached.wheel ?? unloaded.wheel ?? 0),
              after,
            });
          }
          const counted = rounds.filter((round) => round.gap <= 50 && round.before >= 800);
          const context = `${title}: ${JSON.stringify(rounds)}`;
          expect(counted.length, context).toBeGreaterThanOrEqual(3);
          expect(
            counted.filter((round) => Math.abs(round.before - round.after) > 2),
            context,
          ).toEqual([]);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps a place for each file that a tab shows, and for a tab moved to a new Space",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "page-a", "a.html");
        yield* wheelBy(window, "a.html", 900);
        yield* settled(topOf(window, "a.html"), (top) => top > 500, "20 seconds");
        const a = yield* topOf(window, "a.html");
        yield* open(window, "page-b", "b.html", false);
        yield* wheelBy(window, "b.html", 300);
        yield* settled(topOf(window, "b.html"), (top) => top > 200, "20 seconds");
        const b = yield* topOf(window, "b.html");
        yield* open(window, "page-a", "a.html", false);
        yield* scrolledTo(window, "a.html", a);
        yield* open(window, "page-b", "b.html", false);
        yield* scrolledTo(window, "b.html", b);
        yield* promise(async () => {
          await tabTitled(window, "b.html").click({ button: "right" });
          await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
        });
        yield* promise(() => viewOf(window, "b.html").ready());
        yield* scrolledTo(window, "b.html", b);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "ends a closed tab's place, and brings it back with Reopen closed tab",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "harbor.txt");
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* open(window, "log", "harbor.txt");
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const second = yield* topOf(window, "harbor.txt");
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* promise(async () => {
          await tabTitled(window, "first").click({ button: "right" });
          await window.page.locator(".pico-menu").getByText("Reopen closed tab").click();
        });
        yield* promise(() => viewOf(window, "harbor.txt").ready());
        yield* scrolledTo(window, "harbor.txt", second);
        expect(place).toBeGreaterThan(500);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the places of a text, a markdown and an HTML tab that move to a new Space, and of a Space that was closed and reopened",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        const places = yield* scrollAll(window, open);
        for (const [, title] of kinds) {
          yield* promise(() =>
            window.page.locator(".pico-space-title", { hasText: /^Space 1$/u }).click(),
          );
          yield* promise(async () => {
            await tabTitled(window, title).click({ button: "right" });
            await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
          });
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, places[title] ?? -1);
          // Now the tab is alone in a Panel of its own Space, so moving it again leaves it the same size, and
          // the element is put back within one frame.
          yield* Effect.sleep("2 seconds");
          yield* promise(async () => {
            await tabTitled(window, title).click({ button: "right" });
            await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
          });
          yield* promise(() => viewOf(window, title).ready());
          yield* Effect.sleep("3 seconds");
          yield* scrolledTo(window, title, places[title] ?? -1);
        }
        yield* promise(async () => {
          const current = await window.page
            .locator('.pico-space-title[aria-pressed="true"]')
            .innerText();
          await window.page
            .getByRole("button", { name: `Close ${current}`, exact: true })
            .click({ force: true });
        });
        yield* promise(() =>
          window.page.getByRole("button", { name: "Reopen", exact: true }).click(),
        );
        yield* promise(() => viewOf(window, "a.html").ready());
        yield* scrolledTo(window, "a.html", places["a.html"] ?? -1);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "goes to a clicked line, also in a tab that shows the file, and then to where its reader scrolled",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        yield* open(window, "other", "other.txt");
        yield* promise(() => tabTitled(window, "first").click());
        const click = () =>
          Effect.gen(function* () {
            yield* promise(() => tabTitled(window, "first").click());
            yield* promise(() =>
              replyShowing(window).getByRole("link", { name: "line", exact: true }).click(),
            );
          });
        const inView = () =>
          promise(() =>
            body(window, "harbor.txt").evaluate((scroller) => {
              const mark = scroller.querySelector('[data-lines="300-300"]');
              if (mark === null) return false;
              const [from, to] = [mark.getBoundingClientRect(), scroller.getBoundingClientRect()];
              return from.top >= to.top && from.bottom <= to.bottom;
            }),
          );
        yield* click();
        yield* settled(panels(window), (shown) =>
          shown.some((each) => each.includes("harbor.txt *")),
        );
        yield* settled(inView(), Boolean, "20 seconds");
        yield* wheelBy(window, "harbor.txt", -20_000);
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* Effect.sleep("1 second");
        yield* reload(window);
        yield* promise(() => viewOf(window, "harbor.txt").ready());
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* click();
        yield* settled(inView(), Boolean, "20 seconds");
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "shows the end of a file that got shorter while the app was closed, keeps the place for when it grows, and shows the same line when lines were added below",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, project } = yield* setup;
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "harbor.txt");
        yield* quit(window);
        const file = `${project}/harbor.txt`;
        yield* Effect.promise(() => writeFile(file, lines.split("\n").slice(0, 60).join("\n")));
        const shorter = yield* launch();
        yield* settled(panels(shorter), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(shorter, "harbor.txt").click());
        yield* promise(() => body(shorter, "harbor.txt").locator("text=line 60 ").waitFor());
        yield* settled(
          promise(() =>
            body(shorter, "harbor.txt").evaluate(
              (each) => each.scrollHeight - each.clientHeight - each.scrollTop,
            ),
          ),
          (left) => Math.abs(left) <= 2,
          "20 seconds",
        );
        expect(yield* promise(() => shorter.page.getByText("could not be read").count())).toBe(0);
        yield* quit(shorter);
        yield* Effect.promise(() =>
          writeFile(file, `${lines}\n${lines.replaceAll("harbor", "pier")}`),
        );
        const longer = yield* launch();
        yield* settled(panels(longer), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(longer, "harbor.txt").click());
        yield* promise(() =>
          body(longer, "harbor.txt").locator("text=line 400 of the pier log").waitFor(),
        );
        yield* scrolledTo(longer, "harbor.txt", place);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "lets a user plugin keep a place of its own tab through the service, and read it after a reload",
    () =>
      Effect.gen(function* () {
        const { window, reload } = yield* setup;
        yield* openFromMenu(window, "me/places/panel", undefined, panelWith(window, "Sessions"));
        const last = window.page.getByTestId("last");
        yield* settled(
          promise(() => last.innerText()),
          (text) => text === "null",
          "20 seconds",
        );
        yield* promise(() => window.page.getByRole("button", { name: "Keep row 7" }).click());
        yield* settled(
          promise(() => last.innerText()),
          (text) => text === "kept",
          "20 seconds",
        );
        yield* reload(window);
        yield* settled(
          promise(() => window.page.getByTestId("last").innerText()),
          (text) => text === '{"row":7}',
          "20 seconds",
        );
      }).pipe(Effect.scoped),
    400_000,
  );
  it.effect(
    "keeps where a scroll without input left the page, when it came in two steps with a pause, for text and for an HTML page",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        for (const [link, title] of [
          ["log", "harbor.txt"],
          ["page-a", "a.html"],
        ] as const) {
          yield* open(window, link, title);
          // A drag on the scrollbar reaches the page as a scroll without any wheel, touch, key or mouse input in the
          // content. The scroll comes in two steps with a pause between them, and the Linux runner draws no
          // scrollbar that a mouse could hold.
          const goTo = (top: number) =>
            promise(() =>
              title === "a.html"
                ? frame(window, title)
                    .locator("html")
                    .evaluate((_, to) => scrollTo({ top: to, behavior: "instant" }), top)
                : body(window, title).evaluate(
                    (each, to) => each.scrollTo({ top: to, behavior: "instant" }),
                    top,
                  ),
            );
          yield* goTo(300);
          yield* Effect.sleep("1100 millis");
          yield* goTo(900);
          yield* Effect.sleep("1 second");
          const place = yield* topOf(window, title);
          expect(place, `${title} was scrolled`).toBeGreaterThan(800);
          yield* reload(window);
          yield* promise(() => tabTitled(window, title).click());
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, place);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the place of a rendered markdown file apart from the place of its source",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "notes", "notes.md");
        yield* wheelBy(window, "notes.md", 900);
        yield* settled(topOf(window, "notes.md"), (top) => top > 500, "20 seconds");
        const rendered = yield* topOf(window, "notes.md");
        const radio = (name: string) =>
          window.page.getByRole("radiogroup", { name: "Shown by" }).getByRole("radio", { name });
        yield* promise(() => radio("pico/files-ui").click());
        yield* promise(() => body(window, "notes.md").getByText("# Harbor notes").waitFor());
        yield* scrolledTo(window, "notes.md", 0);
        yield* wheelBy(window, "notes.md", 400);
        yield* settled(topOf(window, "notes.md"), (top) => top > 300, "20 seconds");
        const source = yield* topOf(window, "notes.md");
        yield* Effect.sleep("1 second");
        yield* promise(() => radio("pico/markdown-preview").click());
        yield* scrolledTo(window, "notes.md", rendered);
        yield* Effect.sleep("1 second");
        yield* promise(() => radio("pico/files-ui").click());
        yield* scrolledTo(window, "notes.md", source);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "brings back each of several tabs at its own place when a closed Space is reopened",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        const wheels = { "harbor.txt": 700, "notes.md": 1300, "a.html": 1000 } as const;
        const places: Record<string, number> = {};
        for (const [, title] of kinds) {
          yield* open(window, linkOf(title), title);
          yield* wheelBy(window, title, wheels[title]);
          yield* settled(topOf(window, title), (top) => top > 400, "20 seconds");
          yield* Effect.sleep("1 second");
          places[title] = yield* topOf(window, title);
        }
        expect(new Set(Object.values(places)).size).toBe(3);
        yield* promise(() =>
          window.page.getByRole("button", { name: "New Space", exact: true }).click(),
        );
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).hover(),
        );
        yield* promise(() => window.page.getByRole("button", { name: "Close Space 1" }).click());
        yield* promise(() =>
          window.page.getByRole("button", { name: "Reopen", exact: true }).click(),
        );
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).click(),
        );
        for (const [, title] of kinds) {
          yield* promise(() => tabTitled(window, title).click());
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, places[title] ?? -1);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the place when a page scrolls itself while it loads",
    () =>
      Effect.gen(function* () {
        const { window, open, reload, userData } = yield* setup;
        yield* open(window, "script", "script.html");
        yield* Effect.sleep("2 seconds");
        yield* wheelBy(window, "script.html", 900);
        yield* settled(topOf(window, "script.html"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "script.html");
        yield* Effect.sleep("1 second");
        yield* reload(window);
        yield* promise(() => tabTitled(window, "script.html").click());
        yield* promise(() => viewOf(window, "script.html").ready());
        yield* Effect.sleep("2 seconds");
        yield* quit(window);
        const rows = yield* storedRows(userData);
        expect(JSON.stringify(rows)).toContain(`\\"top\\":${place}`);
      }).pipe(Effect.scoped),
    400_000,
  );
});
