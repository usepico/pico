import {
  getDocument,
  normalizeUnicode,
  PasswordException,
  type PDFPageProxy,
  PDFWorker,
  TextLayer,
  VerbosityLevel,
  version,
} from "pdfjs-dist/legacy/build/pdf.mjs";
// The page of every window then holds the licenses of what it loads and of the data files it is given.
import "./pdfjs-licenses.txt" with { type: "file" };
import { type Goal, type Link, type Pdf, Refused } from "./document.ts";
import type { Size } from "./pages/rows.ts";
import { steadyContext } from "./steady-context.ts";

export { version };

// The folders of pdfjs-dist, by what pdf.js calls the kind of file it asks for.
const folders = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };

const web = new Set(["http:", "https:", "mailto:"]);

const closesWithin = 1000;

const spansInAFrame = 500;

// The window lays out the spans of a text layer with the next frame, and stands still when a dense page sends it all its
// spans before that.
const paced = (text: ReadableStream<{ readonly items: ReadonlyArray<unknown> }>) => {
  let spans = 0;
  return text.pipeThrough(
    new TransformStream({
      transform: async (chunk, controller) => {
        controller.enqueue(chunk);
        spans += chunk.items.length;
        if (spans < spansInAFrame) return;
        spans = 0;
        await new Promise(requestAnimationFrame);
      },
    }),
  );
};

const sizeOf = (page: PDFPageProxy): Size => page.getViewport({ scale: 1 });

type Explicit = ReadonlyArray<unknown>;

// What a link's destination names on its page: [page, { name: "XYZ" }, left, top, zoom] and its like.
const topIn = ([, fit, first, second, , fourth]: Explicit) => {
  const name = (fit as { readonly name?: unknown } | undefined)?.name;
  const top =
    name === "XYZ"
      ? second
      : name === "FitH" || name === "FitBH"
        ? first
        : name === "FitR"
          ? fourth
          : null;
  return typeof top === "number" ? top : null;
};

export const openPdf = async (
  data: Uint8Array,
  // pdf.js would parse in the window when a worker of its own does not start, which can freeze it.
  port: Worker,
  dataFile: (name: string) => Promise<Uint8Array>,
): Promise<Pdf> => {
  const worker = new PDFWorker({ port: port as never, verbosity: VerbosityLevel.ERRORS });
  const broke = new Promise<never>((_, reject) => {
    port.addEventListener("error", (event) => reject(new Refused("broken", event.message)));
  });
  broke.catch(() => undefined);
  const task = getDocument({
    worker,
    // The bytes move to the worker, and the caller keeps its own.
    data: data.slice(),
    verbosity: VerbosityLevel.ERRORS,
    useWorkerFetch: false,
    maxImageSize: 2 ** 26,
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
  const close = async () => {
    await Promise.race([
      task.destroy().catch(() => undefined),
      // @effect-diagnostics-next-line globalTimers:off -- pdf.js and its worker live outside any Effect
      new Promise((resolve) => setTimeout(resolve, closesWithin)),
    ]);
    worker.destroy();
    port.terminate();
    // A worker that was busy has not answered, and pdf.js then leaves the document's fonts in the window.
    for (const font of document.fonts)
      if (font.family.includes(`_${task.docId}_`)) document.fonts.delete(font);
  };
  const document_ = await Promise.race([task.promise, broke]).catch(async (error: unknown) => {
    void close();
    throw error instanceof Refused
      ? error
      : new Refused(error instanceof PasswordException ? "protected" : "broken", error);
  });
  if (document_.numPages < 1) {
    void close();
    throw new Refused("empty");
  }

  const goalOf = async (link: {
    readonly url?: string;
    readonly dest?: string | Explicit | null;
  }): Promise<Goal | undefined> => {
    if (link.url !== undefined) {
      const url = URL.parse(link.url);
      return url !== null && web.has(url.protocol) ? { kind: "web", href: url.href } : undefined;
    }
    const to =
      typeof link.dest === "string" ? await document_.getDestination(link.dest) : link.dest;
    const target = to?.[0];
    if (to === null || to === undefined || target === null || target === undefined)
      return undefined;
    const page =
      typeof target === "number" ? target : await document_.getPageIndex(target as never);
    if (page < 0 || page >= document_.numPages) return undefined;
    const top = topIn(to);
    if (top === null) return { kind: "page", page, part: 0 };
    const view = (await document_.getPage(page + 1)).getViewport({ scale: 1 });
    const [, y = 0] = view.convertToViewportPoint(0, top);
    return { kind: "page", page, part: Math.min(Math.max(y / view.height, 0), 1) };
  };

  return {
    pages: document_.numPages,
    size: async (page) => sizeOf(await document_.getPage(page + 1)),
    draw: (index, canvas) => {
      let stop: (() => void) | undefined;
      let stopped = false;
      const draw = async () => {
        const page = await document_.getPage(index + 1);
        if (stopped) throw new Error("cancelled");
        const size = sizeOf(page);
        const scale = Math.min(canvas.width / size.width, canvas.height / size.height);
        const render = page.render({
          canvas: null,
          canvasContext: steadyContext(canvas),
          viewport: page.getViewport({ scale }),
        });
        stop = () => render.cancel();
        await render.promise;
        page.cleanup();
      };
      return {
        done: Promise.race([draw(), broke]),
        cancel: () => {
          stopped = true;
          stop?.();
        },
      };
    },
    text: async (index, into) => {
      const page = await document_.getPage(index + 1);
      await new TextLayer({
        textContentSource: paced(
          page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        ),
        container: into,
        viewport: page.getViewport({ scale: 1 }),
      }).render();
    },
    links: async (index) => {
      const page = await document_.getPage(index + 1);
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
    close,
  };
};

// The text of a selection as the PDF means it: a text layer holds a ligature as the one character it is drawn with.
export const plainText = (text: string) => normalizeUnicode(text.replaceAll("\0", ""));
