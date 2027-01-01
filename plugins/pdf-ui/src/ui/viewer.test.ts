// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi } from "vitest";
import { Away, isWhole, Refused } from "@usepico/pdf-ui/testing";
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

describe("a PDF that changes", () => {
  it.effect(
    "stays on screen until the new pages are drawn, which then stand where the reader was",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, canvases, scroll, seen } = yield* viewerOn(view);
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
        expect(old.state.closed).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays on screen while its file is cut, which a line says after three seconds, until the file is whole",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const { viewer, answers, canvases, told } = yield* viewerOn(view);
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
        expect(old.state.closed).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect("stays when the new bytes are no PDF, and goes when they are a protected one", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
      const { viewer, answers, canvases, told } = yield* viewerOn(view);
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
      expect(old.state.closed).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("shows only the last of many versions, and ends every document it opened", () =>
    Effect.gen(function* () {
      const { viewer, answers, scroller } = yield* viewerOn(view);
      const late = fakePdf(square(1));
      const unready = fakePdf(square(1), { quick: false });
      const last = fakePdf(square(5));
      let open: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (open = resolve));
      answers.push(
        () => held.then(() => late.pdf),
        () => Promise.resolve(unready.pdf),
        () => Promise.resolve(last.pdf),
      );
      viewer.show(whole);
      viewer.show(other);
      yield* turns;
      viewer.show(whole);
      yield* turns;
      open();
      yield* turns;
      expect(scroller.querySelectorAll('[data-testid="pdf-ui/page"]').length).toBe(5);
      viewer.close();
      expect([late, unready, last].map(({ state }) => state.closed)).toStrictEqual([1, 1, 1]);
      expect(scroller.childElementCount).toBe(0);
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
  it.effect("is told while pico is away, and the pages are drawn again once it is there", () =>
    Effect.gen(function* () {
      const { viewer, answers, ask, files, told } = yield* viewerOn(view);
      const first = fakePdf(square(3));
      const again = fakePdf(square(3));
      answers.push(
        () => Promise.resolve(first.pdf),
        () => Promise.resolve(again.pdf),
      );
      files.read = () => Promise.reject(new Away());
      let arrive: () => void = () => undefined;
      files.arrives = () => new Promise<void>((resolve) => (arrive = resolve));
      viewer.show(whole);
      yield* turns;
      yield* Effect.promise(() => expect(ask("cmaps/H.bcmap")).rejects.toThrow());
      expect(told.at(-1)).toStrictEqual({ ...shown, lacks: [{ what: "text", comes: true }] });
      arrive();
      yield* turns;
      expect(told.at(-1)).toStrictEqual(shown);
      expect([first.state.closed, again.state.closed]).toStrictEqual([1, 0]);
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

describe("the end of a PDF", () => {
  it.each([
    ["at the end", "%PDF-1.7\nx\n%%EOF", true],
    ["before zeros that fill up the file", `%PDF-1.7\n%%EOF\n${"\0".repeat(5000)}`, true],
    ["before a few bytes of another program", `%PDF-1.7\n%%EOF\n${"x".repeat(900)}`, true],
    ["only of its first part", `%PDF-1.7\n%%EOF\n${"x".repeat(3000)}`, false],
    ["nowhere", "%PDF-1.7\nx", false],
    ["in no byte", "", false],
  ])("%s", (_where, content, found) => {
    expect(isWhole(text(content))).toBe(found);
  });
});
