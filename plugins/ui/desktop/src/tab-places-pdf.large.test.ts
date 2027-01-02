// @effect-diagnostics nodeBuiltinImport:off
import { writeFile } from "node:fs/promises";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { line, link, numbered, pdfWith } from "../test/pdf-ui-samples.ts";
import { FirstParty } from "../test/pico.ts";
import { body, setup, tabTitled, viewOf, wheelBy } from "../test/tab-places-window.ts";

const paper = pdfWith([
  {
    draws: line("To sheet twelve"),
    notes: [link("40 435 300 460", "/Dest [11 /XYZ 0 250 0]")],
  },
  ...Array.from({ length: 19 }, (_, at) => ({ draws: line(`Sheet ${at + 2}`) })),
]);

// The page at the top of the view, by its name, and how much of it lies above.
const placeIn = (window: Window, name: string) =>
  promise(() =>
    body(window, name).evaluate((view) => {
      const { top } = view.getBoundingClientRect();
      const page = [...view.querySelectorAll('[data-testid="pdf-ui/page"]')].find(
        (each) => each.getBoundingClientRect().bottom > top,
      );
      const box = page?.getBoundingClientRect();
      return { page: page?.ariaLabel, part: box === undefined ? 0 : (top - box.top) / box.height };
    }),
  );
type Seen = Effect.Success<ReturnType<typeof placeIn>>;

const near = (one: Seen, other: Seen) =>
  one.page === other.page && Math.abs(one.part - other.part) < 0.005;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab that shows a PDF in the desktop window", (it) => {
  it.effect(
    "comes back at the page and the part of it that its reader left, or went to with a link, after another tab and another file, a move to a new Space, a reload, and a restart at another width",
    () =>
      Effect.gen(function* () {
        const { window, project, open, reload, launch } = yield* setup;
        yield* promise(() => writeFile(`${project}/paper.pdf`, paper));
        yield* promise(() => writeFile(`${project}/leaflet.pdf`, numbered(9)));
        const is = (on: Window, name: string, place: Seen) =>
          settled(placeIn(on, name), (now) => near(now, place), "20 seconds");
        yield* open(window, "paper", "paper.pdf");
        yield* promise(() => body(window, "paper.pdf").getByText("To sheet twelve").click());
        const linked = { page: "Page 12 of 20", part: 0.5 };
        yield* is(window, "paper.pdf", linked);

        yield* open(window, "leaflet", "leaflet.pdf", false);
        yield* wheelBy(window, "leaflet.pdf", 900);
        yield* settled(
          placeIn(window, "leaflet.pdf"),
          ({ page }) => page !== "Page 1 of 9",
          "20 seconds",
        );
        yield* Effect.sleep("500 millis");
        const leaflet = yield* placeIn(window, "leaflet.pdf");
        yield* open(window, "paper", "paper.pdf", false);
        yield* is(window, "paper.pdf", linked);
        yield* open(window, "leaflet", "leaflet.pdf", false);
        yield* is(window, "leaflet.pdf", leaflet);

        yield* open(window, "paper", "paper.pdf", false);
        yield* wheelBy(window, "paper.pdf", 700);
        yield* settled(placeIn(window, "paper.pdf"), (now) => !near(now, linked), "20 seconds");
        yield* Effect.sleep("500 millis");
        const left = yield* placeIn(window, "paper.pdf");
        yield* promise(() => tabTitled(window, "first").click());
        yield* Effect.sleep("500 millis");
        yield* promise(() => tabTitled(window, "paper.pdf").click());
        yield* is(window, "paper.pdf", left);

        yield* Effect.sleep("1 second");
        yield* reload(window);
        yield* promise(() => tabTitled(window, "paper.pdf").click());
        yield* promise(() => viewOf(window, "paper.pdf").ready());
        yield* is(window, "paper.pdf", left);

        // The second move leaves the tab the same size, and its element is put back within one frame.
        for (let move = 0; move < 2; move++) {
          yield* promise(async () => {
            await tabTitled(window, "paper.pdf").click({ button: "right" });
            await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
          });
          yield* promise(() => viewOf(window, "paper.pdf").ready());
          yield* Effect.sleep("2 seconds");
          yield* is(window, "paper.pdf", left);
        }

        const width = (on: Window) =>
          promise(() => body(on, "paper.pdf").evaluate((each) => each.clientWidth));
        const before = yield* width(window);
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) => {
            const [one] = BrowserWindow.getAllWindows();
            one?.setSize(760, 700);
          }),
        );
        yield* settled(width(window), (now) => now < before - 100, "20 seconds");
        yield* is(window, "paper.pdf", left);
        yield* quit(window);
        const again = yield* launch();
        yield* settled(panels(again), (shown) => shown.length >= 1);
        yield* promise(() => viewOf(again, "paper.pdf").ready());
        yield* is(again, "paper.pdf", left);
        expect((yield* placeIn(again, "paper.pdf")).page).toBe(left.page);
      }).pipe(Effect.scoped),
    400_000,
  );
});
