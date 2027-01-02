// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vitest";
import { Away, Refused } from "@usepico/pdf-ui/testing";
import { fakePdf, square, text, turns, viewerOn } from "../../test/viewer.ts";

const whole = text("%PDF-1.7 a\n%%EOF\n");
const other = text("%PDF-1.7 b\n%%EOF\n");
const cut = text("%PDF-1.7 a");

const shown = { kind: "shown", outdated: false, cut: false, lacks: [] };

// Pages of 100 by 100 pixels with 12 between them, of which two or three are in view.
const view = { width: 124, height: 250 };

describe("the pages of a PDF", () => {
  it.effect("are drawn in the view and around it, and let go far from it", () =>
    Effect.gen(function* () {
      const { viewer, answers, canvases, scroll, seen, told } = yield* viewerOn(view);
      const { pdf, drawings } = fakePdf(square(200));
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      expect(told.at(-1)).toStrictEqual(shown);
      expect(seen().map(({ name, drawn }) => [name, drawn])).toStrictEqual([
        ["Page 1 of 200", true],
        ["Page 2 of 200", true],
        ["Page 3 of 200", true],
      ]);
      expect(drawings.slice(0, 3).map(({ page }) => page)).toStrictEqual([0, 1, 2]);
      const first = canvases();
      yield* scroll(11_200);
      expect(seen().every(({ drawn }) => drawn)).toBe(true);
      expect(canvases().some((canvas) => first.includes(canvas))).toBe(false);
      expect(first.every(({ width, height }) => width === 0 && height === 0)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never have more than 13 canvases, however fast the reader scrolls, and none in view is blank at rest",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, canvases, scroll, seen } = yield* viewerOn({
          width: 124,
          height: 1000,
        });
        const { pdf, drawings } = fakePdf(square(300));
        answers.push(() => Promise.resolve(pdf));
        viewer.show(whole);
        yield* turns;
        let most = 0;
        const live = () =>
          new Set(
            [...canvases(), ...drawings.map(({ canvas }) => canvas)].filter(
              ({ width }) => width > 0,
            ),
          ).size;
        for (let top = 0; top < 33_000; top += 1100) {
          yield* scroll(top);
          most = Math.max(most, live());
        }
        for (let top = 33_000; top >= 0; top -= 2700) {
          yield* scroll(top);
          most = Math.max(most, live());
        }
        expect(most).toBeLessThanOrEqual(13);
        expect(most).toBeGreaterThan(9);
        expect(seen().every(({ drawn }) => drawn)).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["the first document", false],
    ["a changed one", true],
  ] as const)(
    "are all drawn at once in a high window of flat pages, in %s, and no more than fit in it",
    ([, changes]) =>
      Effect.gen(function* () {
        // A page is at least 96 pixels high with 12 between two, so a view of 1738 pixels touches 17 of them at most.
        const { viewer, answers, canvases, scroll, seen } = yield* viewerOn({
          width: 624,
          height: 1738,
        });
        const flat = () => fakePdf(square(60).map(() => ({ width: 600, height: 25 })));
        const last = flat();
        if (changes) answers.push(() => Promise.resolve(flat().pdf));
        answers.push(() => Promise.resolve(last.pdf));
        if (changes) viewer.show(other);
        yield* turns;
        viewer.show(whole);
        yield* turns;
        expect(seen().map(({ name, drawn }) => [name, drawn])).toStrictEqual(
          Array.from({ length: 16 }, (_, at) => [`Page ${at + 1} of 60`, true]),
        );
        expect(last.drawings.map(({ page }) => page)).toStrictEqual(
          Array.from({ length: 16 }, (_, at) => at),
        );
        yield* scroll(12 + 108 * 20 + 90);
        expect(seen().length).toBe(17);
        expect(seen().every(({ drawn }) => drawn)).toBe(true);
        expect(canvases().length).toBe(17);
      }).pipe(Effect.scoped),
  );

  it.effect("have their text before that of a page the reader went past", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroll, scroller } = yield* viewerOn(view);
      const { pdf } = fakePdf(square(40));
      const signals: Array<AbortSignal> = [];
      answers.push(() =>
        Promise.resolve({
          ...pdf,
          text: (page: number, part: (words: string) => HTMLElement, signal: AbortSignal) => {
            if (page !== 0) return pdf.text(page, part, signal);
            signals.push(signal);
            part("dense").append("dense");
            return new Promise<void>(() => undefined);
          },
        }),
      );
      viewer.show(whole);
      yield* turns;
      expect(scroller.textContent).toBe("dense");
      // The first page is out of view here, and near enough to keep its drawing.
      yield* scroll(150);
      expect(signals.map(({ aborted }) => aborted)).toStrictEqual([true, false]);
      expect(scroller.textContent).toBe("densetext of 2text of 3text of 4");
      yield* scroll(3000);
      expect(signals.every(({ aborted }) => aborted)).toBe(true);
      expect(scroller.textContent).toContain("text of 28");
      expect(scroller.textContent).not.toContain("dense");
    }).pipe(Effect.scoped),
  );

  it.effect("stop being drawn when the reader leaves them", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroll } = yield* viewerOn(view);
      const { pdf, drawings } = fakePdf(square(40), { quick: false });
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      expect(drawings.map(({ page, cancelled }) => [page, cancelled])).toStrictEqual([[0, false]]);
      yield* scroll(12 + 112 * 30);
      expect(drawings.map(({ page, cancelled }) => [page, cancelled])).toStrictEqual([
        [0, true],
        [30, false],
      ]);
      expect(drawings[0]?.canvas.width).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("keep their text while a selection reaches into it", () =>
    Effect.gen(function* () {
      const { viewer, answers, canvases, scroll, scroller } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(100)).pdf));
      viewer.show(whole);
      yield* turns;
      const words = () => scroller.textContent ?? "";
      const [first] = scroller.querySelectorAll("span");
      if (first === undefined) throw new Error("no text");
      getSelection()?.selectAllChildren(first);
      yield* scroll(5600);
      expect(words()).toContain("text of 1text of 48");
      expect(canvases().length).toBeLessThan(13);
      getSelection()?.removeAllRanges();
      yield* scroll(8000);
      expect(words().startsWith("text of 1text")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("are drawn with no more pixels than a browser gives a canvas, in their own shape", () =>
    Effect.gen(function* () {
      const drawnIn = (webkit: boolean) =>
        Effect.gen(function* () {
          const { viewer, answers, canvases } = yield* viewerOn(
            { width: 4024, height: 1000 },
            { webkit },
          );
          answers.push(() => Promise.resolve(fakePdf([{ width: 100, height: 300 }]).pdf));
          viewer.show(whole);
          yield* turns;
          const [canvas] = canvases();
          if (canvas === undefined) throw new Error("the page is not drawn");
          expect(canvas.height / canvas.width).toBeCloseTo(3, 2);
          return canvas.width * canvas.height;
        }).pipe(Effect.scoped);
      const pixels = [yield* drawnIn(false), yield* drawnIn(true)];
      for (const [at, limit] of [2 ** 25, 2 ** 24].entries()) {
        expect(pixels[at]).toBeLessThanOrEqual(limit);
        expect(pixels[at]).toBeGreaterThan(limit * 0.99);
      }
    }),
  );

  it.effect("are added below the ones in view, which stay where they are", () =>
    Effect.gen(function* () {
      const { viewer, answers, seen, scroller } = yield* viewerOn(view);
      const sizes = [...square(40), ...square(60).map(() => ({ width: 100, height: 700 }))];
      const { pdf, sized } = fakePdf(sizes, { quick: false });
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      const before = seen().map(({ name, top, height }) => ({ name, top, height }));
      expect(before.length).toBe(3);
      expect(scroller.querySelectorAll('[data-testid="pdf-ui/page"]').length).toBe(40);
      sized();
      yield* turns;
      expect(scroller.querySelectorAll('[data-testid="pdf-ui/page"]').length).toBe(100);
      expect(seen().map(({ name, top, height }) => ({ name, top, height }))).toStrictEqual(before);
    }).pipe(Effect.scoped),
  );

  it.effect("say in the place of a page that it cannot be drawn, and go on with the next", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroller, seen } = yield* viewerOn(view);
      const { pdf, drawings } = fakePdf(square(3), { quick: false });
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      drawings[0]?.fail();
      yield* turns;
      drawings[1]?.finish();
      yield* turns;
      const broken = scroller.querySelector('[data-testid="pdf-ui/page"]');
      expect(broken?.textContent).toBe("This page cannot be shown because it contains errors.");
      expect(seen().map(({ drawn }) => drawn)).toStrictEqual([false, true, false]);
      expect(drawings.map(({ page }) => page)).toStrictEqual([0, 1, 2]);
      expect(drawings[0]?.canvas.width).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("keep the reader at the same part of the same page when the space changes", () =>
    Effect.gen(function* () {
      const { viewer, answers, resize, scroll, seen } = yield* viewerOn(view);
      const { pdf, drawings } = fakePdf(square(60));
      answers.push(() => Promise.resolve(pdf));
      viewer.show(whole);
      yield* turns;
      yield* scroll(12 + 112 * 30 + 50);
      expect(seen()[0]).toMatchObject({ name: "Page 31 of 60", top: -50, height: 100 });
      yield* resize({ width: 324, height: 250 });
      expect(seen()[0]).toMatchObject({ name: "Page 31 of 60", top: -150, height: 300 });
      expect(drawings.at(-1)?.canvas.width).toBe(300);
      yield* resize(view);
      expect(seen()[0]).toMatchObject({ name: "Page 31 of 60", top: -50, height: 100 });
    }).pipe(Effect.scoped),
  );

  it.effect("are drawn again when the window moves to a screen with more pixels", () =>
    Effect.gen(function* () {
      const { viewer, answers, canvases, toScreen } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(1)).pdf));
      viewer.show(whole);
      yield* turns;
      expect(canvases().map(({ width }) => width)).toStrictEqual([100]);
      yield* toScreen(2);
      expect(canvases().map(({ width }) => width)).toStrictEqual([200]);
    }).pipe(Effect.scoped),
  );
});

describe("a copy", () => {
  const copied = (scroller: HTMLElement) => {
    const event = new Event("copy", { bubbles: true, cancelable: true });
    const data: Array<string> = [];
    Object.assign(event, {
      clipboardData: { setData: (type: string, value: string) => data.push(type, value) },
    });
    (scroller.querySelector("span") ?? scroller).dispatchEvent(event);
    return { data, taken: event.defaultPrevented };
  };

  it.effect("puts what is selected on the clipboard, and leaves it alone when nothing is", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroller } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(1)).pdf));
      viewer.show(whole);
      yield* turns;
      getSelection()?.removeAllRanges();
      expect(copied(scroller)).toStrictEqual({ data: [], taken: false });
      const [first] = scroller.querySelectorAll("span");
      if (first === undefined) throw new Error("no text");
      getSelection()?.selectAllChildren(first);
      expect(copied(scroller)).toStrictEqual({ data: ["text/plain", "text of 1"], taken: true });
      getSelection()?.removeAllRanges();
    }).pipe(Effect.scoped),
  );
});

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
});

describe("a PDF that changes", () => {
  it.effect(
    "stays on screen until the new pages are drawn, which then stand where the reader was",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, canvases, closed, scroll, seen } = yield* viewerOn(view);
        const old = fakePdf(square(60));
        const next = fakePdf(square(60), { quick: false });
        answers.push(
          () => Promise.resolve(old.pdf),
          () => Promise.resolve(next.pdf),
        );
        viewer.show(whole);
        yield* turns;
        yield* scroll(12 + 112 * 30 + 50);
        const before = canvases();
        viewer.show(other);
        next.sized();
        yield* turns;
        expect(canvases()).toStrictEqual(before);
        expect(next.drawings.map(({ page }) => page)).toStrictEqual([30]);
        for (let at = 0; at < 2; at++) {
          next.drawings[at]?.finish();
          yield* turns;
          expect(canvases()).toStrictEqual(before);
        }
        next.drawings[2]?.finish();
        yield* turns;
        expect(seen().map(({ name, top, drawn }) => [name, top, drawn])).toStrictEqual([
          ["Page 31 of 60", -50, true],
          ["Page 32 of 60", 62, true],
          ["Page 33 of 60", 174, true],
        ]);
        expect(canvases().some((canvas) => before.includes(canvas))).toBe(false);
        expect(closed).toStrictEqual([true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays on screen while its file is cut, which a line says after three seconds, until the file is whole",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const { viewer, answers, canvases, closed, told } = yield* viewerOn(view);
        const old = fakePdf(square(3));
        const next = fakePdf(square(4));
        answers.push(
          () => Promise.resolve(old.pdf),
          () => Promise.resolve(next.pdf),
        );
        viewer.show(whole);
        yield* turns;
        const before = canvases();
        viewer.show(new Uint8Array());
        viewer.show(cut);
        yield* turns;
        vi.advanceTimersByTime(2999);
        expect(told.at(-1)).toStrictEqual(shown);
        vi.advanceTimersByTime(1);
        expect(told.at(-1)).toStrictEqual({ ...shown, outdated: true });
        expect(canvases()).toStrictEqual(before);
        viewer.show(other);
        yield* turns;
        expect(told.at(-1)).toStrictEqual(shown);
        expect(closed).toStrictEqual([true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect("stays when the new bytes are no PDF, and goes when they are a protected one", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
      const { viewer, answers, canvases, closed, told } = yield* viewerOn(view);
      const old = fakePdf(square(3));
      answers.push(
        () => Promise.resolve(old.pdf),
        () => Promise.reject(new Refused("broken")),
        () => Promise.reject(new Refused("protected")),
      );
      viewer.show(whole);
      yield* turns;
      viewer.show(other);
      yield* turns;
      vi.advanceTimersByTime(3000);
      expect(told.at(-1)).toStrictEqual({ ...shown, outdated: true });
      viewer.show(whole);
      yield* turns;
      expect(told.at(-1)).toStrictEqual({ kind: "refused", why: "protected" });
      expect(canvases()).toStrictEqual([]);
      expect(closed).toStrictEqual([true, true, true]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ends a document at once when a newer one comes or the viewer closes, also while it is parsed",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, closed, scroller } = yield* viewerOn(view);
        answers.push(
          () => new Promise(() => undefined),
          () => Promise.resolve(fakePdf(square(5)).pdf),
          () => Promise.resolve(fakePdf(square(1), { quick: false }).pdf),
          () => new Promise(() => undefined),
        );
        viewer.show(whole);
        expect(closed).toStrictEqual([false]);
        viewer.show(other);
        expect(closed).toStrictEqual([true, false]);
        yield* turns;
        viewer.show(whole);
        yield* turns;
        expect(closed).toStrictEqual([true, false, false]);
        viewer.show(other);
        expect(closed).toStrictEqual([true, false, true, false]);
        expect(scroller.querySelectorAll('[data-testid="pdf-ui/page"]').length).toBe(5);
        viewer.close();
        expect(closed).toStrictEqual([true, true, true, true]);
        expect(scroller.childElementCount).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect("into a shorter one shows its last pages, which are drawn when they come", () =>
    Effect.gen(function* () {
      const { viewer, answers, canvases, scroll, seen } = yield* viewerOn(view);
      const next = fakePdf(square(50), { quick: false });
      answers.push(
        () => Promise.resolve(fakePdf(square(100)).pdf),
        () => Promise.resolve(next.pdf),
      );
      viewer.show(whole);
      yield* turns;
      yield* scroll(12 + 112 * 80);
      const before = canvases();
      viewer.show(other);
      yield* turns;
      expect(next.drawings).toStrictEqual([]);
      next.sized();
      yield* turns;
      expect(next.drawings.map(({ page }) => page)).toStrictEqual([47]);
      for (let at = 0; at < 3; at++) {
        expect(canvases()).toStrictEqual(before);
        next.drawings[at]?.finish();
        yield* turns;
      }
      // The pages end 12 pixels below the last one.
      expect(seen().map(({ name, top, drawn }) => [name, top, drawn])).toStrictEqual([
        ["Page 48 of 50", -86, true],
        ["Page 49 of 50", 26, true],
        ["Page 50 of 50", 138, true],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows the page that its reader left again once it has that page again", () =>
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

  it.effect("keeps no link of the old pages that had not got to its page", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroller, seen } = yield* viewerOn(view);
      const old = fakePdf(square(100), { quick: false });
      const next = fakePdf(square(100));
      const links = [
        {
          area: { left: 0, top: 0, width: 1, height: 0.1 },
          goal: { kind: "page", page: 80, part: 0 },
        },
      ] as const;
      answers.push(
        () => Promise.resolve({ ...old.pdf, links: () => Promise.resolve(links) }),
        () => Promise.resolve(next.pdf),
      );
      viewer.show(whole);
      yield* turns;
      old.drawings[0]?.finish();
      yield* turns;
      scroller.querySelector<HTMLElement>('[data-testid="pdf-ui/link"]')?.click();
      viewer.show(other);
      yield* turns;
      expect(scroller.textContent).toContain("text of 1");
      expect(seen()[0]).toMatchObject({ name: "Page 1 of 100", top: 12, drawn: true });
    }).pipe(Effect.scoped),
  );
});

describe("a PDF opened first", () => {
  it.effect.each(["protected", "broken", "empty"] as const)("is refused as %s", (why) =>
    Effect.gen(function* () {
      const { viewer, answers, told } = yield* viewerOn(view);
      answers.push(() => Promise.reject(new Refused(why)));
      viewer.show(whole);
      yield* turns;
      expect(told).toStrictEqual([{ kind: "opening" }, { kind: "refused", why }]);
    }).pipe(Effect.scoped),
  );

  it.effect("says that its end is missing when the pages that are there can be shown", () =>
    Effect.gen(function* () {
      const { viewer, answers, told } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(1)).pdf));
      viewer.show(cut);
      yield* turns;
      expect(told.at(-1)).toStrictEqual({ ...shown, cut: true });
    }).pipe(Effect.scoped),
  );
});

describe("a data file that cannot be had", () => {
  it.effect.each([
    ["a whole PDF", false],
    ["a PDF whose end is missing", true],
  ] as const)(
    "is told of %s while pico is away, which is drawn again once it is there",
    ([, cutShort]) =>
      Effect.gen(function* () {
        const { viewer, answers, ask, closed, files, told } = yield* viewerOn(view);
        const bytes = cutShort ? cut : whole;
        const standing = { ...shown, cut: cutShort };
        answers.push(
          () => Promise.resolve(fakePdf(square(3)).pdf),
          () => Promise.resolve(fakePdf(square(3)).pdf),
        );
        files.read = () => Promise.reject(new Away());
        let arrive: () => void = () => undefined;
        files.arrives = () => new Promise<void>((resolve) => (arrive = resolve));
        viewer.show(bytes);
        yield* turns;
        yield* Effect.promise(() => expect(ask("cmaps/H.bcmap")).rejects.toThrow());
        expect(told.at(-1)).toStrictEqual({
          ...standing,
          lacks: [{ what: "text", comes: true }],
        });
        arrive();
        yield* turns;
        expect(told.at(-1)).toStrictEqual(standing);
        expect(closed).toStrictEqual([true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect("is told as missing for good when pico does not have it", () =>
    Effect.gen(function* () {
      const { viewer, answers, ask, told } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(3)).pdf));
      viewer.show(whole);
      yield* turns;
      yield* Effect.promise(() => expect(ask("wasm/jbig2.wasm")).rejects.toThrow());
      expect(told.at(-1)).toStrictEqual({ ...shown, lacks: [{ what: "pictures", comes: false }] });
    }).pipe(Effect.scoped),
  );
});

describe("a picture that is too large", () => {
  it.effect("is told as missing, and as nothing that comes", () =>
    Effect.gen(function* () {
      const { viewer, answers, leaveOut, told } = yield* viewerOn(view);
      answers.push(() => Promise.resolve(fakePdf(square(3)).pdf));
      viewer.show(whole);
      leaveOut();
      yield* turns;
      const standing = { ...shown, lacks: [{ what: "pictures", comes: false }] };
      expect(told.at(-1)).toStrictEqual(standing);
      leaveOut();
      expect(told.at(-1)).toStrictEqual(standing);
    }).pipe(Effect.scoped),
  );
});
