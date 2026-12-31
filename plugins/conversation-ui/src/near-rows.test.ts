// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { daemonDouble, said, show } from "../test/conversation.ts";

class MarksDouble {
  static readonly all: Array<MarksDouble> = [];
  readonly observed = new Set<Element>();
  readonly run: (entries: ReadonlyArray<{ target: Element; isIntersecting: boolean }>) => void;
  readonly options: IntersectionObserverInit;
  constructor(run: MarksDouble["run"], options: IntersectionObserverInit) {
    this.run = run;
    this.options = options;
    MarksDouble.all.push(this);
  }
  observe(element: Element) {
    this.observed.add(element);
  }
  unobserve(element: Element) {
    this.observed.delete(element);
  }
  disconnect() {
    this.observed.clear();
  }
}

const withMarks = Effect.gen(function* () {
  MarksDouble.all.length = 0;
  vi.stubGlobal("IntersectionObserver", MarksDouble);
  yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
});

describe("the rows of a conversation near the view", () => {
  it.effect(
    "are marked with data-near while the browser says they are within a view height of the scroller, rows that come later are watched too, and a row that moves away loses the mark",
    () =>
      Effect.gen(function* () {
        yield* withMarks;
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("one"), said("two")]);
        const { element } = yield* show(daemon, s1);
        const rows = () => [...element.querySelectorAll("li")] as unknown as Array<HTMLElement>;
        yield* settled(() => rows().length === 2);
        const marks = MarksDouble.all.find((each) => each.observed.size === 2);
        expect(marks?.options.rootMargin).toBe("100% 0px");
        expect(rows().map((row) => row.hasAttribute("data-near"))).toStrictEqual([false, false]);

        const [first, second] = rows() as [HTMLElement, HTMLElement];
        marks?.run([{ target: first as unknown as Element, isIntersecting: true }]);
        expect(rows().map((row) => row.hasAttribute("data-near"))).toStrictEqual([true, false]);
        marks?.run([
          { target: first as unknown as Element, isIntersecting: false },
          { target: second as unknown as Element, isIntersecting: true },
        ]);
        expect(rows().map((row) => row.hasAttribute("data-near"))).toStrictEqual([false, true]);

        yield* daemon.commit([said("three")]);
        yield* settled(() => rows().length === 3);
        expect(marks?.observed.size).toBe(3);
        expect(marks?.observed.has(rows()[2] as unknown as Element)).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are marked with data-open when they leave the near zone holding an expanded item anywhere, wherever the footer is drawn, and lose it when none is expanded",
    () =>
      Effect.gen(function* () {
        yield* withMarks;
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("one")]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => element.querySelectorAll("li").length === 1);
        const marks = MarksDouble.all.find((each) => each.observed.size === 1);
        const row = element.querySelector("li") as unknown as HTMLElement;
        const leave = () =>
          marks?.run([{ target: row as unknown as Element, isIntersecting: false }]);
        const doc = row.ownerDocument;
        const footer = doc.createElement("div");
        const inner = doc.createElement("li");
        const item = doc.createElement("button");
        item.setAttribute("aria-expanded", "false");
        inner.append(item);
        const list = doc.createElement("ul");
        list.append(inner);
        footer.append(list);
        row.append(footer);

        leave();
        expect(row.hasAttribute("data-open")).toBe(false);
        item.setAttribute("aria-expanded", "true");
        leave();
        expect(row.hasAttribute("data-open")).toBe(true);
        item.setAttribute("aria-expanded", "false");
        leave();
        expect(row.hasAttribute("data-open")).toBe(false);

        const inserted = doc.createElement("button");
        inserted.setAttribute("aria-expanded", "true");
        footer.append(inserted);
        leave();
        expect(row.hasAttribute("data-open")).toBe(true);
        inserted.remove();
        leave();
        expect(row.hasAttribute("data-open")).toBe(false);
      }).pipe(Effect.scoped),
  );
});

const css = await Bun.file("plugins/conversation-ui/src/ui/row-list.module.css").text();

describe("the skipping of far rows", () => {
  it("applies only where the browser keeps the scroll in place itself", () => {
    const outside = css.replace(/@supports \(overflow-anchor: auto\) \{[\s\S]*?\n\}\n/u, "");
    expect(css).toContain("@supports (overflow-anchor: auto)");
    expect(css).toContain("content-visibility: auto");
    expect(outside).not.toContain("content-visibility: auto");
  });
});
