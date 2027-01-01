// A Viewer on a scroller of a given size in happy-dom, which lays nothing out, over documents a test opens, draws and
// breaks by hand.
import * as Effect from "effect/Effect";
import {
  type DataFiles,
  type Pdf,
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
  cancelled: boolean;
}

// A document whose sizes and drawings wait for the test, unless it is quick.
export const document_ = (sizes: ReadonlyArray<Size>, { quick = true } = {}) => {
  const drawings: Array<Drawing> = [];
  const state = { closed: 0 };
  let sized: () => void = () => undefined;
  const waiting = quick ? Promise.resolve() : new Promise<void>((resolve) => (sized = resolve));
  const pdf: Pdf = {
    pages: sizes.length,
    size: async (page) => {
      if (page >= 40) await waiting;
      return sizes[page] ?? { width: 0, height: 0 };
    },
    draw: (page, canvas) => {
      let drawing: Drawing | undefined;
      const done = new Promise<void>((resolve, reject) => {
        drawing = {
          page,
          canvas,
          finish: resolve,
          fail: () => reject(new Error("broken")),
          cancelled: false,
        };
        drawings.push(drawing);
        if (quick) resolve();
      });
      return {
        done,
        cancel: () => {
          if (drawing !== undefined) drawing.cancelled = true;
          drawing?.fail();
        },
      };
    },
    text: () => Promise.resolve(),
    links: () => Promise.resolve([]),
    close: () => {
      state.closed += 1;
      return Promise.resolve();
    },
  };
  return { pdf, drawings, state, sized: () => sized() };
};

export const square = (pages: number): ReadonlyArray<Size> =>
  Array.from({ length: pages }, () => ({ width: 100, height: 100 }));

export const viewerOn = ({ width, height }: Size) =>
  Effect.gen(function* () {
    Object.defineProperty(CSS, "supports", { configurable: true, value: () => false });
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
    const told: Array<Standing> = [];
    // The document or the failure that the next opening answers with.
    const answers: Array<() => Promise<Pdf>> = [];
    const files: { -readonly [Each in keyof DataFiles]: DataFiles[Each] } = {
      read: () => Promise.reject(new Error("no file")),
      arrives: () => new Promise(() => undefined),
    };
    // The files that the last opening asks for.
    let ask: (name: string) => Promise<Uint8Array> = () => Promise.reject(new Error("not open"));
    const viewer = new Viewer(scroller, {
      files: { read: (name) => files.read(name), arrives: (name) => files.arrives(name) },
      plain: (selected) => selected,
      open: (_data, dataFile) => {
        ask = dataFile;
        return answers.shift()?.() ?? new Promise(() => undefined);
      },
      tell: (standing) => void told.push(standing),
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        viewer.close();
        scroller.remove();
        globalThis.ResizeObserver = own;
      }),
    );
    const canvases = () => [...scroller.querySelectorAll("canvas")];
    return {
      viewer,
      scroller,
      told,
      files,
      answers,
      canvases,
      ask: (name: string) => ask(name),
      // What a reader sees: each page in the view by its name, with the top it has there and whether it is drawn.
      seen: () =>
        [...scroller.querySelectorAll<HTMLElement>('[data-testid="pdf-ui/page"]')]
          .map((page) => ({
            name: page.ariaLabel,
            top: Number.parseFloat(page.style.top) - scroller.scrollTop,
            height: Number.parseFloat(page.style.height),
            drawn: page.querySelector("canvas") !== null,
          }))
          .filter(({ top, height: tall }) => top + tall > 0 && top < size.height),
      scroll: (top: number) =>
        Effect.gen(function* () {
          scroller.scrollTop = top;
          scroller.dispatchEvent(new Event("scroll"));
          yield* Effect.promise(() => new Promise(requestAnimationFrame));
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
