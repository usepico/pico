// A Viewer on a scroller of a given size in happy-dom, which lays nothing out, over documents a test opens, draws and
// breaks by hand.
import * as Effect from "effect/Effect";
import {
  type DataFiles,
  type Open,
  type Pdf,
  type Place,
  type Size,
  type Standing,
  Viewer,
} from "@usepico/pdf-ui/testing";

// Lets every promise that is ready go on.
export const turns = Effect.promise(async () => {
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
});

export const text = (content: string) => new TextEncoder().encode(content);

interface Drawing {
  readonly page: number;
  readonly canvas: HTMLCanvasElement;
  readonly finish: () => void;
  readonly fail: () => void;
  readonly cancelled: boolean;
}

// A document whose sizes and drawings wait for the test, unless it is quick.
export const fakePdf = (sizes: ReadonlyArray<Size>, { quick = true } = {}) => {
  const drawings: Array<Drawing> = [];
  let sized: () => void = () => undefined;
  const waiting = quick ? Promise.resolve() : new Promise<void>((resolve) => (sized = resolve));
  const pdf: Pdf = {
    pages: sizes.length,
    size: async (page) => {
      if (page >= 40) await waiting;
      return sizes[page] ?? { width: 0, height: 0 };
    },
    draw: (page, canvas, signal) =>
      new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error("broken"));
        drawings.push({
          page,
          canvas,
          finish: resolve,
          fail,
          get cancelled() {
            return signal.aborted;
          },
        });
        signal.addEventListener("abort", fail);
        if (quick) resolve();
      }),
    text: (page, part) => {
      const span = document.createElement("span");
      span.textContent = `text of ${page + 1}`;
      part(`text of ${page + 1}`).append(span);
      return Promise.resolve();
    },
    links: () => Promise.resolve([]),
  };
  return { pdf, drawings, sized: () => sized() };
};

export const square = (pages: number): ReadonlyArray<Size> =>
  Array.from({ length: pages }, () => ({ width: 100, height: 100 }));

const setRatio = (ratio: number) =>
  Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, value: ratio });

export const viewerOn = (
  { width, height }: Size,
  {
    webkit = false,
    start = null,
  }: { readonly webkit?: boolean; readonly start?: Place | null } = {},
) =>
  Effect.gen(function* () {
    Object.defineProperty(globalThis, "CSS", {
      configurable: true,
      value: { supports: (property: string) => webkit && property === "-webkit-touch-callout" },
    });
    const scroller = document.createElement("div");
    const size = { width, height };
    Object.defineProperties(scroller, {
      clientWidth: { get: () => size.width },
      clientHeight: { get: () => size.height },
    });
    document.body.append(scroller);
    let resized: () => void = () => undefined;
    const own = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(changed: () => void) {
        resized = changed;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    let moved: () => void = () => undefined;
    const ownMedia = globalThis.matchMedia;
    globalThis.matchMedia = (() => ({
      addEventListener: (_name: string, changed: () => void) => (moved = changed),
    })) as unknown as typeof matchMedia;
    const told: Array<Standing> = [];
    // Whether each document that was opened, in that order, is closed.
    const closed: Array<boolean> = [];
    // The document or the failure that the next opening answers with.
    const answers: Array<() => Promise<Pdf>> = [];
    const files: { -readonly [Each in keyof DataFiles]: DataFiles[Each] } = {
      read: () => Promise.reject(new Error("no file")),
      arrives: () => new Promise(() => undefined),
    };
    const kept: Array<Place> = [];
    // What the last opening can call.
    let called: Parameters<Open>[1] | undefined;
    const viewer = new Viewer(scroller, {
      files: { read: (name) => files.read(name), arrives: (name) => files.arrives(name) },
      plain: (selected) => selected,
      open: (_data, options) => {
        called = options;
        const at = closed.push(false) - 1;
        return {
          pdf: answers.shift()?.() ?? new Promise(() => undefined),
          close: () => void (closed[at] = true),
        };
      },
      tell: (standing) => void told.push(standing),
      start,
      keep: (place) => void kept.push(place),
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        viewer.close();
        scroller.remove();
        globalThis.ResizeObserver = own;
        globalThis.matchMedia = ownMedia;
        setRatio(1);
      }),
    );
    const canvases = () => [...scroller.querySelectorAll("canvas")];
    const pages = () => [...scroller.querySelectorAll<HTMLElement>('[data-testid="pdf-ui/page"]')];
    const isSeen = (page: HTMLElement) => {
      const top = Number.parseFloat(page.style.top) - scroller.scrollTop;
      return top + Number.parseFloat(page.style.height) > 0 && top < size.height;
    };
    return {
      viewer,
      scroller,
      told,
      kept,
      files,
      answers,
      canvases,
      seenCanvases: () =>
        pages()
          .filter(isSeen)
          .flatMap((page) => [...page.querySelectorAll("canvas")]),
      closed,
      ask: async (name: string) => called?.dataFile(name),
      leaveOut: () => called?.leftOut(),
      // What a reader sees: each page in the view by its name, with the top it has there and whether it is drawn.
      seen: () =>
        pages()
          .filter(isSeen)
          .map((page) => ({
            name: page.ariaLabel,
            top: Number.parseFloat(page.style.top) - scroller.scrollTop,
            height: Number.parseFloat(page.style.height),
            drawn: page.querySelector("canvas") !== null,
          })),
      scroll: (top: number) =>
        Effect.gen(function* () {
          scroller.scrollTop = top;
          scroller.dispatchEvent(new Event("scroll"));
          yield* Effect.promise(() => new Promise(requestAnimationFrame));
          yield* turns;
        }),
      // The scroller is taken out of the window and put back.
      putBack: () => {
        scroller.scrollTop = 0;
        scroller.dispatchEvent(new Event("animationstart"));
      },
      // The window moves to a screen with this many device pixels in a CSS pixel.
      toScreen: (ratio: number) =>
        Effect.gen(function* () {
          setRatio(ratio);
          moved();
          yield* turns;
        }),
      resize: (next: Size) =>
        Effect.gen(function* () {
          Object.assign(size, next);
          resized();
          yield* turns;
        }),
    };
  });
