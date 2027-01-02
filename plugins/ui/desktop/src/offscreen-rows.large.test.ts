import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Locator, Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import type { TranscriptApi } from "@usepico/transcript/api";
import { BuiltApp, envWith, openApp, shownOnLinux } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const replies = 300;
const paragraph = "The quick brown fox reads a file and prints forty two lines of it, then stops. ";

const entries: ReadonlyArray<NewEntry> = [
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW002",
    data: { from: "pico/server", text: "go" },
  },
  { kind: "run-start", data: {} },
  ...Array.from({ length: replies }, (_, n): NewEntry => ({
    kind: "model-result",
    data: {
      _tag: "Reply",
      model,
      content: [
        { type: "text", text: `Reply ${n}\n\n${`${paragraph}\n\n`.repeat(3)}` },
      ] as ReadonlyArray<Schema.Json>,
      stop: "end",
      usage,
      seen: 1,
    },
  })),
  { kind: "run-end", data: { _tag: "Done" } },
];

const opened = (extraToml = "") =>
  Effect.gen(function* () {
    const { dir, home, release, env } = yield* picoHomeWith(extraToml);
    yield* startDaemon({ home, release, env });
    const script = yield* scriptOn(home);
    const project = `${dir}/demo`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/transcript/create", { id: s1, cwd: project });
    for (let at = 0; at < entries.length; at += 100)
      yield* script("pico/transcript/write", { session: s1, entries: entries.slice(at, at + 100) });
    yield* script("pico/workspaces/open", { workspace, session: s1 });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* settled(panels(window), (shown) => shown.length === 1, "20 seconds");
    yield* openFromTree(window, s1);
    yield* promise(() =>
      window.page
        .locator('[aria-label="Conversation"]')
        .getByText(`Reply ${replies - 1}`)
        .waitFor(),
    );
    return { page: window.page, app: window.app };
  });

// How the assistant rows stand against the view: whether the browser skips each one's content, and
// whether its own box is left whole.
const standing = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
      const view = scroller.getBoundingClientRect();
      const rows = [
        ...scroller.querySelectorAll<HTMLElement>('li[data-type="pico/conversation-ui/assistant"]'),
      ].map((row) => {
        const box = row.getBoundingClientRect();
        const content = row.querySelector<HTMLElement>('[aria-label="Agent"]');
        if (content === null) throw new Error("an assistant row has no Agent content");
        return {
          inReach:
            box.bottom > view.top - view.height / 2 && box.top < view.bottom + view.height / 2,
          inView: box.bottom > view.top && box.top < view.bottom,
          skipped: !content.checkVisibility({
            contentVisibilityAuto: true,
          }),
          whole: getComputedStyle(row).contentVisibility === "visible",
        };
      });
      return {
        rows: rows.length,
        skipped: rows.filter(({ skipped }) => skipped).length,
        inView: rows.filter(({ inView }) => inView).length,
        inViewWhole: rows.filter(({ inView, whole }) => inView && whole).length,
        inReachWhole: rows.filter(({ inReach, whole }) => inReach && whole).length,
        inReach: rows.filter(({ inReach }) => inReach).length,
        inViewSkipped: rows.filter(({ inView, skipped }) => inView && skipped).length,
      };
    }),
  );

const scrollToMiddle = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
      scroller.scrollTop = -scroller.scrollHeight / 2;
    }),
  );

// A row of the conversation, found by where it stands, whose footer shows below it.
const middleRow = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
      const view = scroller.getBoundingClientRect();
      const rows = [
        ...scroller.querySelectorAll<HTMLElement>('li[data-type="pico/conversation-ui/assistant"]'),
      ];
      const row = rows.find((each) => {
        const box = each.getBoundingClientRect();
        return box.bottom > view.top + 60 && box.bottom < view.bottom - 120;
      });
      row?.setAttribute("data-probe", "");
      return row === undefined ? null : row.getBoundingClientRect().bottom;
    }),
  );

// Scrolls so that the bottom of the assistant row nearest the middle of the view stands 80 px under its top.
const placeRow = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
      const view = scroller.getBoundingClientRect();
      const rows = [
        ...scroller.querySelectorAll<HTMLElement>('li[data-type="pico/conversation-ui/assistant"]'),
      ];
      const middle = (view.top + view.bottom) / 2;
      const row = rows.sort(
        (a, b) =>
          Math.abs(a.getBoundingClientRect().bottom - middle) -
          Math.abs(b.getBoundingClientRect().bottom - middle),
      )[0];
      if (row === undefined) return false;
      row.setAttribute("data-probe", "");
      scroller.scrollTop += row.getBoundingClientRect().bottom - (view.top + 80);
      return true;
    }),
  );

const noBox = { x: 0, y: 0, width: 0, height: 0 };

const settledView = (page: Page) =>
  settled(
    standing(page),
    (now) => now.inView > 0 && now.inReachWhole === now.inReach,
    "20 seconds",
  );

const dateOf = (time: Locator) =>
  promise(() => time.evaluate((each) => getComputedStyle(each, "::after").display));

// How many of the points along the panel's left edge that lie in the view show the panel itself.
const panelHits = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const view = (
        document.querySelector('[aria-label="Conversation"]') as HTMLElement
      ).getBoundingClientRect();
      const panel = document.querySelector("[data-panel]") as HTMLElement;
      const box = panel.getBoundingClientRect();
      let hits = 0;
      let points = 0;
      for (
        let y = Math.max(box.top, view.top) + 4;
        y < Math.min(box.bottom, view.bottom) - 4;
        y += 20
      ) {
        points++;
        const hit = document.elementFromPoint(box.left + 20, y);
        if (hit !== null && panel.contains(hit)) hits++;
      }
      return { hits, points };
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the rows of a long conversation in the desktop window", (it) => {
  it.effect(
    "skips the content of the rows far from the view, leaves the rows in the view whole, and follows the view when it moves",
    () =>
      Effect.gen(function* () {
        const { page } = yield* opened();
        const atEnd = yield* settledView(page);
        expect(atEnd.rows).toBe(replies);
        expect(atEnd.inViewSkipped).toBe(0);
        expect(atEnd.skipped).toBeGreaterThan(replies - 20);

        yield* scrollToMiddle(page);
        const middle = yield* settledView(page);
        expect(middle.inViewSkipped).toBe(0);
        expect(middle.skipped).toBeGreaterThan(replies - 20);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the full date under a row's time whole, down to the bottom edge of its box, whether the row was far from the view when the conversation opened",
    () =>
      Effect.gen(function* () {
        const { page } = yield* opened();
        yield* scrollToMiddle(page);
        yield* settledView(page);
        yield* settled(middleRow(page), (at) => at !== null, "20 seconds");
        const row = page.locator("li[data-probe]");
        const time = row.locator("time");
        const pointer = (over: boolean) =>
          promise(async () => {
            const box = (await time.boundingBox()) ?? noBox;
            await (over
              ? page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
              : page.mouse.move(2, 2));
          });
        // The date has no pointer events of its own, so a point of it is hit only where nothing clips it.
        yield* promise(() =>
          page.addStyleTag({
            content: "[data-footer] time::after { pointer-events: auto !important; }",
          }),
        );
        const dateAt = (fraction: number) =>
          promise(() =>
            time.evaluate((each, fraction) => {
              const footer = (each.closest("[data-footer]") as HTMLElement).getBoundingClientRect();
              const height = Number.parseFloat(getComputedStyle(each, "::after").height);
              const y = footer.bottom + 2 + fraction * height;
              return document.elementFromPoint(footer.left + 10, y) === each;
            }, fraction),
          );

        yield* settled(
          Effect.andThen(pointer(true), dateOf(time)),
          (display) => display === "block",
          "15 seconds",
        );
        const height = yield* promise(() =>
          time.evaluate((each) => Number.parseFloat(getComputedStyle(each, "::after").height)),
        );
        expect(height).toBeGreaterThan(16);
        expect(yield* dateAt(0.1)).toBe(true);
        expect(yield* dateAt(0.95)).toBe(true);
        yield* settled(
          Effect.andThen(pointer(false), dateOf(time)),
          (display) => display === "none",
          "15 seconds",
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows a footer item's panel over the rows below whole, also while its row is more than a view above the view",
    () =>
      Effect.gen(function* () {
        const { page, app } = yield* opened('[plugins."@acme/panel-ui"]\nenabled = true\n');
        yield* promise(() =>
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1024, 380)),
        );
        yield* scrollToMiddle(page);
        yield* settledView(page);
        yield* placeRow(page);
        yield* settledView(page);
        const row = page.locator("li[data-probe]");
        yield* settled(
          promise(async () => {
            if ((await row.locator("[data-panel]").count()) === 0)
              await row.getByRole("button", { name: "Panel" }).click();
            return row.locator("[data-panel]").count();
          }),
          (count) => count === 1,
          "15 seconds",
        );
        const near = yield* panelHits(page);
        expect(near.points).toBeGreaterThan(0);
        expect(near.hits).toBe(near.points);

        const view = yield* promise(
          async () => (await page.locator('[aria-label="Conversation"]').boundingBox()) ?? noBox,
        );
        const awayFrom = () =>
          promise(() =>
            row.evaluate((each) => {
              const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
              return {
                away: scroller.getBoundingClientRect().top - each.getBoundingClientRect().bottom,
                view: scroller.clientHeight,
              };
            }),
          );
        const above = yield* settled(
          Effect.gen(function* () {
            const now = yield* awayFrom();
            if (now.away > now.view) return now;
            yield* promise(async () => {
              await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
              await page.mouse.wheel(0, 100);
            });
            return yield* awayFrom();
          }),
          ({ away, view: height }) => away > height,
          "15 seconds",
        );
        expect(above.away).toBeGreaterThan(above.view);
        const far = yield* panelHits(page);
        expect(far.points).toBeGreaterThan(0);
        expect(far.hits).toBe(far.points);

        const drawn = () =>
          promise(() => row.evaluate((each) => getComputedStyle(each).contentVisibility));
        const toggle = promise(() =>
          row.evaluate((each) => each.querySelector<HTMLElement>("[aria-expanded]")?.click()),
        );
        yield* toggle;
        yield* settled(drawn(), (visibility) => visibility === "auto", "20 seconds");
        yield* toggle;
        yield* settled(drawn(), (visibility) => visibility === "visible", "20 seconds");
      }).pipe(Effect.scoped),
    240_000,
  );
});
