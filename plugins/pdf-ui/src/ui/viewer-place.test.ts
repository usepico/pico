// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fakePdf, square, text, turns, viewerOn } from "../../test/viewer.ts";

const whole = text("%PDF-1.7 a\n%%EOF\n");
const other = text("%PDF-1.7 b\n%%EOF\n");

// Pages of 100 by 100 pixels with 12 between them, of which two or three are in view.
const view = { width: 124, height: 250 };

describe("the place where a reader left a PDF", () => {
  it.effect("is shown first, once its page is laid out, and only the reader moves it", () =>
    Effect.gen(function* () {
      const { viewer, answers, kept, resize, scroll, scroller, seen } = yield* viewerOn(view, {
        start: { page: 80, part: 0.5 },
      });
      const { pdf, sized } = fakePdf(square(100), { quick: false });
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      expect(scroller.childElementCount).toBe(0);
      sized();
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 81 of 100", top: -50 });
      // A browser may show a place some part of a pixel away from where it was put.
      yield* scroll(scroller.scrollTop - 0.6);
      yield* resize({ width: 224, height: 250 });
      expect(seen()[0]).toMatchObject({ name: "Page 81 of 100", top: -100 });
      expect(kept).toStrictEqual([]);
      yield* scroll(scroller.scrollTop + 50);
      expect(kept).toStrictEqual([{ page: 80, part: 0.75 }]);
    }).pipe(Effect.scoped),
  );

  it.effect("is the end of a file that no longer has its page", () =>
    Effect.gen(function* () {
      const { viewer, answers, seen } = yield* viewerOn(view, { start: { page: 80, part: 0 } });
      answers.push(() => Promise.resolve(fakePdf(square(5)).pdf));
      viewer.show(whole);
      yield* turns;
      // The pages end 12 pixels below the last one.
      expect(seen().at(-1)).toMatchObject({ name: "Page 5 of 5", top: 138 });
    }).pipe(Effect.scoped),
  );

  it.effect("is shown again when the element is taken out of the window and put back", () =>
    Effect.gen(function* () {
      const { viewer, answers, kept, putBack, scroll, seen } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(30)).pdf));
      viewer.show(whole);
      yield* turns;
      yield* scroll(12 + 112 * 20 + 30);
      putBack();
      yield* turns;
      expect(seen().map(({ name, top, drawn }) => [name, top, drawn])[0]).toStrictEqual([
        "Page 21 of 30",
        -30,
        true,
      ]);
      expect(kept.length).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("is shown again once a file that got shorter has its page again", () =>
    Effect.gen(function* () {
      const { viewer, answers, kept, scroll, scroller, seen } = yield* viewerOn(view);
      for (const pages of [30, 10, 30])
        answers.push(() => Promise.resolve(fakePdf(square(pages)).pdf));
      viewer.show(whole);
      yield* turns;
      yield* scroll(12 + 112 * 20 + 30);
      expect(kept).toStrictEqual([{ page: 20, part: 0.3 }]);
      viewer.show(other);
      yield* turns;
      expect(seen().at(-1)).toMatchObject({ name: "Page 10 of 10", top: 138 });
      // The browser says that the view is now at the end, where no reader put it.
      yield* scroll(scroller.scrollTop);
      viewer.show(whole);
      yield* turns;
      expect(seen()[0]).toMatchObject({ name: "Page 21 of 30", top: -30 });
      expect(kept.length).toBe(1);
    }).pipe(Effect.scoped),
  );
});
