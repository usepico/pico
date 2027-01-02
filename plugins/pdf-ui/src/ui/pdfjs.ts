import {
  getDocument,
  normalizeUnicode,
  PasswordException,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PageViewport,
  PDFWorker,
  TextLayer,
  VerbosityLevel,
  version,
} from "pdfjs-dist/legacy/build/pdf.mjs";
// The page of every window then holds the licenses of what it loads and of the data files it is given.
import "./pdfjs-licenses.txt" with { type: "file" };
import { type Goal, type Link, type Opening, type Pdf, Refused } from "./document.ts";
import { onPhone } from "./pages/canvases.ts";
import type { Size } from "./pages/rows.ts";
import { steadyContext } from "./steady-context.ts";

export { version };

// The folders of pdfjs-dist, by what pdf.js calls the kind of file it asks for.
const folders = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };

const web = new Set(["http:", "https:", "mailto:"]);

// The pixels of a picture. One of more than most is left out. One of more than kept is made smaller as it is decoded.
// The window takes at most 2 GB more while it decodes one of 150 million, which is more than a sheet of A2 at 600 dots
// for each inch.
const pictures = {
  desktop: { most: 150_000_000, kept: 2 ** 26 },
  phone: { most: 40_000_000, kept: 2 ** 25 },
};

const closesWithin = 1000;

// The spans of text that the window gets in a frame, and that it lays out and paints together.
const spansInAPart = 500;

// pdf.js stops at this many spans in a page too.
const mostParts = 200;

const sizeOf = (page: PDFPageProxy): Size => page.getViewport({ scale: 1 });

type Text = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;

// The rectangle that holds the text. The window asks every span of a part under the pointer whether it is hit, so a
// part that covers no more than its text keeps a dense page quick.
const clipOf = ({ items, styles }: Text, view: PageViewport) => {
  let [left, top, right, bottom] = [view.width, view.height, 0, 0];
  for (const item of items) {
    if (!("transform" in item)) continue;
    const [a, b, c, d, x, y] = item.transform as [number, number, number, number, number, number];
    const size = Math.hypot(c, d) || item.height;
    const unit = Math.hypot(a, b) || 1;
    // The line of a vertical font goes down from where that of another one goes to the right.
    const down = styles[item.fontName]?.vertical === true;
    const [alongX, alongY] = down ? [b / unit, -a / unit] : [a / unit, b / unit];
    for (const end of [0, down ? item.height : item.width])
      for (const side of [-size, size]) {
        const [atX = 0, atY = 0] = view.convertToViewportPoint(
          x + alongX * end - alongY * side,
          y + alongY * end + alongX * side,
        );
        left = Math.min(left, atX);
        right = Math.max(right, atX);
        top = Math.min(top, atY);
        bottom = Math.max(bottom, atY);
      }
  }
  const part = (length: number, whole: number) => `${Math.max(0, (100 * length) / whole)}%`;
  return `inset(${part(top, view.height)} ${part(view.width - right, view.width)} ${part(view.height - bottom, view.height)} ${part(left, view.width)})`;
};

type Explicit = ReadonlyArray<unknown>;

// Where the numbers of a link's destination stand: [page, { name: "XYZ" }, left, top, zoom] and its like.
const edges: Readonly<Record<string, { readonly x: Explicit; readonly y: Explicit }>> = {
  XYZ: { x: [2], y: [3] },
  FitH: { x: [], y: [2] },
  FitBH: { x: [], y: [2] },
  FitV: { x: [2], y: [] },
  FitBV: { x: [2], y: [] },
  FitR: { x: [2, 4], y: [3, 5] },
};

// How much of the page, as it is shown, lies above what the destination names. On a page that is turned to its side,
// the left of the PDF is its top or its bottom.
const partOf = (to: Explicit, view: PageViewport) => {
  const turned = view.rotation % 180 !== 0;
  const name = String((to[1] as { readonly name?: unknown } | undefined)?.name);
  const tops = (edges[name]?.[turned ? "x" : "y"] ?? [])
    .map((at) => to[Number(at)])
    .filter((value) => typeof value === "number")
    .map((value) => view.convertToViewportPoint(turned ? value : 0, turned ? 0 : value)[1] ?? 0);
  return tops.length === 0 ? 0 : Math.min(Math.max(Math.min(...tops) / view.height, 0), 1);
};

const pdfOf = (opened: PDFDocumentProxy, broke: Promise<never>): Pdf => {
  const goalOf = async (link: {
    readonly url?: string;
    readonly dest?: string | Explicit | null;
  }): Promise<Goal | undefined> => {
    if (link.url !== undefined) {
      const url = URL.parse(link.url);
      return url !== null && web.has(url.protocol) ? { kind: "web", href: url.href } : undefined;
    }
    const to = typeof link.dest === "string" ? await opened.getDestination(link.dest) : link.dest;
    const target = to?.[0];
    if (to === null || to === undefined || target === null || target === undefined)
      return undefined;
    const page = typeof target === "number" ? target : await opened.getPageIndex(target as never);
    if (page < 0 || page >= opened.numPages) return undefined;
    const view = (await opened.getPage(page + 1)).getViewport({ scale: 1 });
    return { kind: "page", page, part: partOf(to, view) };
  };

  return {
    pages: opened.numPages,
    size: async (page) => sizeOf(await Promise.race([opened.getPage(page + 1), broke])),
    draw: async (index, canvas, signal) => {
      const page = await Promise.race([opened.getPage(index + 1), broke]);
      signal.throwIfAborted();
      const size = sizeOf(page);
      const scale = Math.min(canvas.width / size.width, canvas.height / size.height);
      const render = page.render({
        canvas: null,
        canvasContext: steadyContext(canvas),
        viewport: page.getViewport({ scale }),
      });
      signal.addEventListener("abort", () => render.cancel());
      await Promise.race([render.promise, broke]);
      page.cleanup();
    },
    text: async (index, part, signal) => {
      const page = await opened.getPage(index + 1);
      signal.throwIfAborted();
      const viewport = page.getViewport({ scale: 1 });
      // A part is laid out as the page is before it is turned.
      const upright = page.getViewport({ scale: 1, rotation: 0 });
      const reader = page.streamTextContent({ disableNormalization: true }).getReader();
      // pdf.js stops its worker only for a reason that is an error.
      const stop = () => void reader.cancel(new Error("no more text")).catch(() => undefined);
      signal.addEventListener("abort", stop);
      const held: Text = { items: [], styles: {}, lang: null };
      const lay = async () => {
        const words = held.items.map((item) =>
          "str" in item ? item.str + (item.hasEOL ? " " : "") : "",
        );
        const container = part(words.join(""));
        container.style.setProperty("--user-unit", String(viewport.userUnit));
        await new TextLayer({ textContentSource: held, container, viewport }).render();
        container.style.clipPath = clipOf(held, upright);
        held.items.length = 0;
      };
      for (let parts = 0; parts < mostParts;) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        held.items.push(...value.items);
        Object.assign(held.styles, value.styles);
        held.lang ??= value.lang;
        if (held.items.length < spansInAPart) continue;
        await lay();
        parts += 1;
        await new Promise(requestAnimationFrame);
      }
      if (held.items.length > 0) await lay();
      stop();
    },
    links: async (index) => {
      const page = await opened.getPage(index + 1);
      const view = page.getViewport({ scale: 1 });
      const annotations = await page.getAnnotations({ intent: "display" });
      const found = await Promise.all(
        annotations
          .filter(({ subtype }) => subtype === "Link")
          .map(async (link): Promise<ReadonlyArray<Link>> => {
            const goal = await goalOf(link).catch(() => undefined);
            if (goal === undefined) return [];
            const [x1, y1, x2, y2] = link.rect;
            const [ax = 0, ay = 0] = view.convertToViewportPoint(x1, y1);
            const [bx = 0, by = 0] = view.convertToViewportPoint(x2, y2);
            const area = {
              left: Math.min(ax, bx) / view.width,
              top: Math.min(ay, by) / view.height,
              width: Math.abs(ax - bx) / view.width,
              height: Math.abs(ay - by) / view.height,
            };
            return [{ area, goal }];
          }),
      );
      return found.flat();
    },
  };
};

export const openPdf = (
  data: Uint8Array,
  // pdf.js would parse in the window when a worker of its own does not start, which can freeze it.
  port: Worker,
  {
    dataFile,
    leftOut,
  }: {
    readonly dataFile: (name: string) => Promise<Uint8Array>;
    // A page is drawn without a picture that is too large.
    readonly leftOut: () => void;
  },
): Opening => {
  // pdf-worker.mjs reads the warnings.
  const worker = new PDFWorker({ port: port as never, verbosity: VerbosityLevel.WARNINGS });
  port.addEventListener("message", ({ data: said }) => {
    if (said === "left out") leftOut();
  });
  const broke = new Promise<never>((_, reject) => {
    port.addEventListener("error", (event) => reject(new Refused("broken", event.message)));
  });
  broke.catch(() => undefined);
  const picture = onPhone() ? pictures.phone : pictures.desktop;
  const task = getDocument({
    worker,
    // The bytes move to the worker, and the caller keeps its own.
    data: data.slice(),
    verbosity: VerbosityLevel.ERRORS,
    useWorkerFetch: false,
    maxImageSize: picture.most,
    canvasMaxAreaInBytes: 4 * picture.kept,
    BinaryDataFactory: class {
      async fetch({
        kind,
        filename,
      }: {
        readonly kind: keyof typeof folders;
        readonly filename: string;
      }) {
        const name = `${folders[kind]}/${filename}`;
        // pdf.js draws nothing of a page when the failure of a font has no message.
        return dataFile(name).catch((cause: unknown) => {
          throw new Error(`${name} cannot be had`, { cause });
        });
      }
    },
  });
  const end = () => {
    worker.destroy();
    port.terminate();
    // A worker that was busy has not answered, and pdf.js then leaves the document's fonts in the window, and the canvas
    // that it measured the text on.
    TextLayer.cleanup();
    for (const font of document.fonts)
      if (font.family.includes(`_${task.docId}_`)) document.fonts.delete(font);
  };
  let parsed = false;
  const close = () => {
    // pdf.js ends well only once the worker has answered, which it cannot do while it parses. There is nothing of the
    // document in the window then.
    const destroyed = task.destroy().catch(() => undefined);
    if (!parsed) return end();
    void Promise.race([
      destroyed,
      // @effect-diagnostics-next-line globalTimers:off -- pdf.js and its worker live outside any Effect
      new Promise((resolve) => setTimeout(resolve, closesWithin)),
    ]).then(end);
  };
  const pdf = Promise.race([task.promise, broke]).then(
    (opened) => {
      parsed = true;
      if (opened.numPages < 1) throw new Refused("empty");
      return pdfOf(opened, broke);
    },
    (error: unknown) => {
      if (error instanceof Refused) throw error;
      throw new Refused(error instanceof PasswordException ? "protected" : "broken", error);
    },
  );
  return { pdf, close };
};

// The text of a selection as the PDF means it: a text layer holds a ligature as the one character it is drawn with.
export const plainText = (text: string) => normalizeUnicode(text.replaceAll("\0", ""));
