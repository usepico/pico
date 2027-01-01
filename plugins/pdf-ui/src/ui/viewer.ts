import { Away } from "./data-file.ts";
import { type Pdf, type Refusal, Refused } from "./document.ts";
import { followed } from "./pages/links.ts";
import { Pages } from "./pages/pages.ts";
import type { Place } from "./pages/rows.ts";
import type { Lack, Standing } from "./standing.ts";

export interface DataFiles {
  // Rejects with Away while pico has the file and cannot be reached.
  readonly read: (name: string) => Promise<Uint8Array>;
  // Resolves once the file is on this device.
  readonly arrives: (name: string) => Promise<unknown>;
}

// A slow writer leaves a file cut for a while, and macOS reports the end of a write late, so a document on screen
// stays this long without a word about newer bytes that cannot be shown.
const patience = 3000;

const marker = new TextEncoder().encode("%%EOF");
const tail = 1024;

// A PDF ends with %%EOF, which a cut one has not reached. Some programs fill up a file with zeros after it.
export const isWhole = (data: Uint8Array) => {
  let end = data.length;
  while (end > 0 && data[end - 1] === 0) end -= 1;
  for (let at = end - marker.length; at >= 0 && at >= end - tail; at--)
    if (marker.every((byte, offset) => data[at + offset] === byte)) return true;
  return false;
};

export type Opening = (
  data: Uint8Array,
  dataFile: (name: string) => Promise<Uint8Array>,
) => Promise<Pdf>;

// A document of some bytes, and what is known of it.
interface Opened {
  readonly pages: Pages;
  readonly cut: boolean;
  readonly lacks: Map<Lack["what"], boolean>;
  outdated: boolean;
  place: Place;
}

// Draws the PDF it was given last into a scroller. The pages of other bytes stay until the new ones are drawn where
// the reader is, and then change place with them in one step.
export class Viewer {
  readonly #scroller: HTMLElement;
  readonly #files: DataFiles;
  readonly #open: Opening;
  readonly #tell: (standing: Standing) => void;
  readonly #ends = new AbortController();
  readonly #sizes = new ResizeObserver(() => this.#fit());
  #shown: Opened | null = null;
  #next: Pages | null = null;
  #goal: Place | null = null;
  #turn = 0;
  #frame = 0;
  #waiting: ReturnType<typeof setTimeout> | undefined;

  constructor(
    scroller: HTMLElement,
    options: {
      readonly files: DataFiles;
      readonly open: Opening;
      // The text of a selection as the clipboard gets it.
      readonly plain: (text: string) => string;
      readonly tell: (standing: Standing) => void;
    },
  ) {
    this.#scroller = scroller;
    this.#files = options.files;
    this.#open = options.open;
    this.#tell = options.tell;
    const { signal } = this.#ends;
    scroller.addEventListener("scroll", () => this.#scrolled(), { passive: true, signal });
    scroller.addEventListener(
      "copy",
      (event) => {
        event.clipboardData?.setData("text/plain", options.plain(getSelection()?.toString() ?? ""));
        event.preventDefault();
      },
      { signal },
    );
    followed(scroller, signal);
    this.#sizes.observe(scroller);
    this.#watchRatio();
  }

  // A window that moves to another screen keeps its size in CSS pixels.
  #watchRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        this.#fit();
        this.#watchRatio();
      },
      { once: true, signal: this.#ends.signal },
    );
  }

  show(data: Uint8Array) {
    const turn = ++this.#turn;
    clearTimeout(this.#waiting);
    this.#drop();
    const whole = isWhole(data);
    const refuse = (why: Refusal) => {
      if (turn !== this.#turn) return;
      if (this.#shown === null || why !== "broken") {
        this.#end();
        return this.#tell({ kind: "refused", why });
      }
      // @effect-diagnostics-next-line globalTimers:off -- a callback of pdf.js, outside any Effect
      this.#waiting = setTimeout(() => {
        if (this.#shown === null) return;
        this.#shown.outdated = true;
        this.#stands(this.#shown);
      }, patience);
    };
    if (this.#shown === null) this.#tell({ kind: "opening" });
    else if (!whole) return refuse("broken");
    const lacks: Opened["lacks"] = new Map();
    const dataFile = async (name: string) => {
      try {
        return await this.#files.read(name);
      } catch (error) {
        const comes = error instanceof Away;
        const what = name.startsWith("wasm/") ? "pictures" : "text";
        lacks.set(what, comes && lacks.get(what) !== false);
        if (this.#shown?.lacks === lacks) this.#stands(this.#shown);
        if (comes)
          this.#files.arrives(name).then(
            () => {
              if (turn === this.#turn) this.show(data);
            },
            () => undefined,
          );
        throw error;
      }
    };
    this.#open(data, dataFile).then(
      (pdf) => {
        if (turn === this.#turn) this.#prepare(pdf, { cut: !whole, lacks });
        else void pdf.close();
      },
      (error: unknown) => refuse(error instanceof Refused ? error.why : "broken"),
    );
  }

  #stands({ outdated, cut, lacks }: Opened) {
    const all = [...lacks].map(([what, comes]) => ({ what, comes }));
    this.#tell({ kind: "shown", outdated, cut, lacks: all });
  }

  // Lays out the new document and has it draw what the reader will see. It takes the place of the one on screen once
  // that is drawn. The first document of a viewer has no one to wait for.
  #prepare(pdf: Pdf, known: Pick<Opened, "cut" | "lacks">) {
    const pages: Pages = new Pages(pdf, {
      go: (goal) => this.#go(goal),
      changed: () => {
        if (pages === this.#shown?.pages) {
          if (this.#goal !== null) this.#go(this.#goal);
          this.#see(pages, this.#scroller.scrollTop);
        }
        if (pages !== this.#next) return;
        const before = this.#shown;
        const place = before?.place ?? { page: 0, part: -1 };
        if (!pages.has(place.page + 1)) return;
        const top = pages.rows.topOf(place);
        this.#see(pages, top);
        if (before !== null && !pages.drawn) return;
        this.#next = null;
        this.#shown = { ...known, pages, place, outdated: false };
        this.#scroller.replaceChildren(pages.node);
        this.#scroller.scrollTop = top;
        void before?.pages.close();
        this.#stands(this.#shown);
      },
    });
    this.#next = pages;
    pages.fit(this.#scroller.clientWidth, devicePixelRatio);
  }

  #see(pages: Pages, top: number) {
    pages.look(top, this.#scroller.clientHeight);
  }

  #scrolled() {
    if (this.#shown === null) return;
    const { pages } = this.#shown;
    this.#shown.place = pages.rows.placeAt(this.#scroller.scrollTop);
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => this.#see(pages, this.#scroller.scrollTop));
  }

  // The reader stays at the same part of the same page when the space for the pages changes.
  #fit() {
    const { clientWidth } = this.#scroller;
    if (clientWidth === 0) return;
    this.#next?.fit(clientWidth, devicePixelRatio);
    if (this.#shown === null) return;
    const { pages, place } = this.#shown;
    pages.fit(clientWidth, devicePixelRatio);
    this.#scroller.scrollTop = pages.rows.topOf(place);
    this.#see(pages, this.#scroller.scrollTop);
  }

  // A page that is not laid out yet is gone to once it is.
  #go(goal: Place) {
    const pages = this.#shown?.pages;
    this.#goal = pages?.has(goal.page) === true ? null : goal;
    if (pages !== undefined && this.#goal === null)
      this.#scroller.scrollTop = pages.rows.topOf(goal);
  }

  #drop() {
    void this.#next?.close();
    this.#next = null;
  }

  #end() {
    void this.#shown?.pages.close();
    this.#shown = null;
    this.#scroller.replaceChildren();
  }

  close() {
    this.#turn += 1;
    clearTimeout(this.#waiting);
    cancelAnimationFrame(this.#frame);
    this.#ends.abort();
    this.#sizes.disconnect();
    this.#drop();
    this.#end();
  }
}
