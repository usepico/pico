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

describe("a PDF that changes", () => {
  it.effect(
    "stays on screen until the new pages are drawn, which then stand where the reader was",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, closed, scroll, seen, seenCanvases } = yield* viewerOn(view);
        const old = fakePdf(square(60));
        const next = fakePdf(square(60), { quick: false });
        answers.push(
          () => Promise.resolve(old.pdf),
          () => Promise.resolve(next.pdf),
        );
        viewer.show(whole);
        yield* turns;
        yield* scroll(12 + 112 * 30 + 50);
        const before = seenCanvases();
        expect(before.length).toBe(3);
        viewer.show(other);
        next.sized();
        yield* turns;
        expect(seenCanvases()).toStrictEqual(before);
        expect(next.drawings.map(({ page }) => page)).toStrictEqual([30]);
        for (let at = 0; at < 2; at++) {
          next.drawings[at]?.finish();
          yield* turns;
          expect(seenCanvases()).toStrictEqual(before);
        }
        next.drawings[2]?.finish();
        yield* turns;
        expect(seen().map(({ name, top, drawn }) => [name, top, drawn])).toStrictEqual([
          ["Page 31 of 60", -50, true],
          ["Page 32 of 60", 62, true],
          ["Page 33 of 60", 174, true],
        ]);
        expect(seenCanvases().some((canvas) => before.includes(canvas))).toBe(false);
        expect(closed).toStrictEqual([true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has one canvas for each page in view, and so have the new pages, until they take its place",
    () =>
      Effect.gen(function* () {
        const { viewer, answers, canvases, scroll, seen } = yield* viewerOn({
          width: 124,
          height: 500,
        });
        const old = fakePdf(square(60));
        const next = fakePdf(square(60), { quick: false });
        const last = fakePdf(square(60), { quick: false });
        for (const { pdf } of [old, next, last]) answers.push(() => Promise.resolve(pdf));
        const live = () =>
          [old, next, last]
            .flatMap(({ drawings }) => drawings)
            .filter(({ canvas }) => canvas.width > 0).length;
        viewer.show(whole);
        yield* turns;
        yield* scroll(12 + 112 * 20);
        expect(live()).toBe(12);

        // A view of 500 pixels touches 6 pages at most, and two versions have a canvas for each of them.
        const bound = 2 * 6;
        viewer.show(other);
        next.sized();
        yield* turns;
        expect(canvases().length).toBe(5);
        for (let at = 0; at < 4; at++) {
          next.drawings[at]?.finish();
          yield* scroll(12 + 112 * 20 + 12 * at);
          expect(live()).toBeLessThanOrEqual(bound);
        }
        expect(live()).toBeGreaterThan(8);

        // A third version comes before the second is drawn. Until it is laid out, the first is the only one.
        viewer.show(cut);
        yield* turns;
        expect(next.drawings.every(({ canvas }) => canvas.width === 0)).toBe(true);
        expect(canvases().length).toBe(12);
        viewer.show(whole);
        last.sized();
        yield* turns;
        for (let at = 0; last.drawings[at] !== undefined; at++) {
          expect(live()).toBeLessThanOrEqual(bound);
          last.drawings[at]?.finish();
          yield* turns;
        }
        expect(seen().every(({ drawn }) => drawn)).toBe(true);
        expect(last.drawings.filter(({ canvas }) => canvas.width > 0).length).toBe(12);
        expect(live()).toBe(12);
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
      const { viewer, answers, scroll, seen, seenCanvases } = yield* viewerOn(view);
      const next = fakePdf(square(50), { quick: false });
      answers.push(
        () => Promise.resolve(fakePdf(square(100)).pdf),
        () => Promise.resolve(next.pdf),
      );
      viewer.show(whole);
      yield* turns;
      yield* scroll(12 + 112 * 80);
      const before = seenCanvases();
      expect(before.length).toBe(3);
      viewer.show(other);
      yield* turns;
      expect(next.drawings).toStrictEqual([]);
      next.sized();
      yield* turns;
      expect(next.drawings.map(({ page }) => page)).toStrictEqual([47]);
      for (let at = 0; at < 3; at++) {
        expect(seenCanvases()).toStrictEqual(before);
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

  // A PDF that waits for a font is on screen, and another version of its file comes.
  const waiting = Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
    const on = yield* viewerOn(view);
    on.files.read = () => Promise.reject(new Away());
    let arrive: () => void = () => undefined;
    on.files.arrives = () => new Promise<void>((resolve) => (arrive = resolve));
    const first = fakePdf(square(3));
    on.answers.push(() => Promise.resolve(first.pdf));
    on.viewer.show(whole);
    yield* turns;
    yield* Effect.promise(() => expect(on.ask("cmaps/H.bcmap")).rejects.toThrow());
    return { ...on, lacks: [{ what: "text", comes: true }], arrive: () => arrive() };
  });

  it.effect("is drawn into the PDF on screen also after a newer file was refused", () =>
    Effect.gen(function* () {
      const { viewer, answers, arrive, canvases, closed, lacks, told } = yield* waiting;
      viewer.show(cut);
      vi.advanceTimersByTime(3000);
      expect(told.at(-1)).toStrictEqual({ ...shown, outdated: true, lacks });
      const before = canvases();
      answers.push(() => Promise.resolve(fakePdf(square(3)).pdf));
      arrive();
      yield* turns;
      // The file is still cut, which the line goes on to say.
      expect(told.at(-1)).toStrictEqual({ ...shown, outdated: true });
      expect(canvases().some((canvas) => before.includes(canvas))).toBe(false);
      expect(closed).toStrictEqual([true, false]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the three seconds of a newer file that was refused as they are", () =>
    Effect.gen(function* () {
      const { viewer, answers, arrive, told } = yield* waiting;
      viewer.show(cut);
      vi.advanceTimersByTime(2000);
      answers.push(() => Promise.resolve(fakePdf(square(3)).pdf));
      arrive();
      yield* turns;
      expect(told.at(-1)).toStrictEqual(shown);
      vi.advanceTimersByTime(1000);
      expect(told.at(-1)).toStrictEqual({ ...shown, outdated: true });
    }).pipe(Effect.scoped),
  );

  it.effect("holds up no newer file, and is drawn into the old one when that is refused", () =>
    Effect.gen(function* () {
      const { viewer, answers, arrive, closed, lacks, told } = yield* waiting;
      let refuse: (why: Refused) => void = () => undefined;
      answers.push(
        () => new Promise((_, reject) => (refuse = reject)),
        () => Promise.resolve(fakePdf(square(3)).pdf),
      );
      viewer.show(other);
      arrive();
      yield* turns;
      expect(closed).toStrictEqual([false, false]);
      expect(told.at(-1)).toStrictEqual({ ...shown, lacks });
      refuse(new Refused("broken"));
      yield* turns;
      expect(closed).toStrictEqual([true, true, false]);
      expect(told.at(-1)).toStrictEqual(shown);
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
