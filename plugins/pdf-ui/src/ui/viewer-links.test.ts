// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fakePdf, square, text, turns, viewerOn } from "../../test/viewer.ts";

const whole = text("%PDF-1.7 a\n%%EOF\n");

// Pages of 100 by 100 pixels with 12 between them, of which two or three are in view.
const view = { width: 124, height: 250 };

describe("a link to a page of the same PDF", () => {
  it.effect("goes to the part of the page it names, also when that page is laid out later", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroller, seen } = yield* viewerOn(view);
      const { pdf, drawings, sized } = fakePdf(square(100), { quick: false });
      const area = { left: 0, top: 0, width: 1, height: 0.1 };
      const links = [
        { area, goal: { kind: "page", page: 9, part: 0 } },
        { area, goal: { kind: "page", page: 80, part: 0.5 } },
      ] as const;
      answers.push(() => Promise.resolve({ ...pdf, links: () => Promise.resolve(links) }));
      viewer.show(whole);
      yield* turns;
      drawings[0]?.finish();
      yield* turns;
      const [near, far] = scroller.querySelectorAll<HTMLElement>('[data-testid="pdf-ui/link"]');
      near?.click();
      expect(seen()[0]).toMatchObject({ name: "Page 10 of 100", top: 0 });
      far?.click();
      expect(seen()[0]).toMatchObject({ name: "Page 10 of 100", top: 0 });
      sized();
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 81 of 100", top: -50 });
    }).pipe(Effect.scoped),
  );
});

describe("a link to a page that is not laid out yet", () => {
  const clicked = (page: number, part: number) =>
    Effect.gen(function* () {
      const on = yield* viewerOn(view);
      const { pdf, drawings, sized } = fakePdf(square(100), { quick: false });
      const links = [
        { area: { left: 0, top: 0, width: 1, height: 0.1 }, goal: { kind: "page", page, part } },
      ] as const;
      on.answers.push(() => Promise.resolve({ ...pdf, links: () => Promise.resolve(links) }));
      on.viewer.show(whole);
      yield* turns;
      drawings[0]?.finish();
      yield* turns;
      const click = () =>
        on.scroller.querySelector<HTMLElement>('[data-testid="pdf-ui/link"]')?.click();
      return { ...on, click, sized };
    });

  it.effect("is not followed once the reader scrolls on", () =>
    Effect.gen(function* () {
      const { click, kept, scroll, seen, sized } = yield* clicked(80, 0);
      click();
      yield* scroll(12 + 112 * 5);
      sized();
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 6 of 100", top: 0 });
      expect(kept).toStrictEqual([{ page: 5, part: 0 }]);
    }).pipe(Effect.scoped),
  );

  it.effect("is followed when the view was only put back at its place meanwhile", () =>
    Effect.gen(function* () {
      const { click, kept, resize, scroll, scroller, seen, sized } = yield* clicked(80, 0.5);
      yield* scroll(40);
      click();
      yield* resize({ width: 224, height: 250 });
      yield* scroll(scroller.scrollTop);
      sized();
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 81 of 100", top: -100 });
      expect(kept.at(-1)).toStrictEqual({ page: 80, part: 0.5 });
    }).pipe(Effect.scoped),
  );

  it.effect("waits for the pages below it, without which the view cannot stand there", () =>
    Effect.gen(function* () {
      // 40 pages are laid out first. The view is higher than what is left of them below this goal.
      const { click, kept, seen, sized } = yield* clicked(39, 0.5);
      click();
      expect(kept).toStrictEqual([]);
      sized();
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 40 of 100", top: -50 });
      expect(kept).toStrictEqual([{ page: 39, part: 0.5 }]);
    }).pipe(Effect.scoped),
  );
});

describe("a page whose box is higher than its drawing", () => {
  it.effect("has its links and its text over the drawing, and is gone to by it", () =>
    Effect.gen(function* () {
      const { viewer, answers, resize, scroller, seen } = yield* viewerOn({
        width: 324,
        height: 250,
      });
      const sizes = square(20).map(() => ({ width: 800, height: 200 }));
      const { pdf } = fakePdf(sizes);
      const links = [
        {
          area: { left: 0, top: 0.5, width: 1, height: 0.1 },
          goal: { kind: "page", page: 5, part: 0.5 },
        },
      ] as const;
      answers.push(() => Promise.resolve({ ...pdf, links: () => Promise.resolve(links) }));
      viewer.show(whole);
      yield* turns;
      const drawn = () => {
        const page = scroller.querySelector<HTMLElement>('[data-testid="pdf-ui/page"]');
        return ["height", "--drawn-width", "--drawn-height", "--drawn-scale"].map((name) =>
          page?.style.getPropertyValue(name),
        );
      };
      // 800 by 200 points on 300 pixels across are 75 high, in a box of at least 96.
      expect(drawn()).toStrictEqual(["96px", "300px", "75px", "0.375"]);
      scroller.querySelector<HTMLElement>('[data-testid="pdf-ui/link"]')?.click();
      expect(seen()[0]).toMatchObject({ name: "Page 6 of 20", top: -37.5 });
      yield* resize({ width: 824, height: 250 });
      expect(drawn()).toStrictEqual(["200px", "800px", "200px", "1"]);
    }).pipe(Effect.scoped),
  );
});
