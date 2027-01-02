import { Away } from "./data-file.ts";
import { type Opening, type Pdf, type Refusal, Refused } from "./document.ts";
import { followed } from "./pages/links.ts";
import { Pages } from "./pages/pages.ts";
import type { Place } from "./pages/rows.ts";
import { dragsOverText, handlesOverText, wakesText } from "./pages/selection.ts";
import type { Lack, Standing } from "./standing.ts";
import { isWhole } from "./whole.ts";

export interface DataFiles {
  // Rejects with Away while pico has the file and cannot be reached.
  readonly read: (name: string) => Promise<Uint8Array>;
  // Resolves once the file is on this device.
  readonly arrives: (name: string) => Promise<unknown>;
}

// A slow writer leaves a file cut for a while, and macOS reports the end of a write late, so a document on screen
// stays this long without a word about newer bytes that cannot be shown.
const patience = 3000;

export type Open = (
  data: Uint8Array,
  options: {
    readonly dataFile: (name: string) => Promise<Uint8Array>;
    readonly leftOut: () => void;
  },
) => Opening;

// A document of some bytes, and what is known of it.
interface Opened {
  readonly data: Uint8Array;
  readonly opening: Opening;
  readonly pages: Pages;
  readonly cut: boolean;
  readonly lacks: Map<Lack["what"], boolean>;
  outdated: boolean;
  // A data file that it lacks has come.
  supplied: boolean;
  // Where a link goes once the pages down to there are laid out.
  goal: Place | null;
}

const ends = (document: { readonly opening: Opening; readonly pages: Pages | null } | null) => {
  document?.pages?.close();
  document?.opening.close();
};

// Draws the PDF it was given last into a scroller. The pages of other bytes stay until the new ones are drawn where
// the reader is, and then change place with them in one step.
export class Viewer {
  readonly #scroller: HTMLElement;
  readonly #files: DataFiles;
  readonly #open: Open;
  readonly #tell: (standing: Standing) => void;
  readonly #ends = new AbortController();
  readonly #sizes = new ResizeObserver(() => this.#fit());
  readonly #keep: (place: Place) => void;
  // Where the reader went last. The view stands elsewhere while the document has no such place.
  #place: Place;
  // Where the scroller was put last, or where the reader left it. The browser may show it up to a pixel away.
  #rest = 0;
  #shown: Opened | null = null;
  #next: { readonly opening: Opening; readonly pages: Pages | null } | null = null;
  #turn = 0;
  #frame = 0;
  #waiting: ReturnType<typeof setTimeout> | undefined;

  constructor(
    scroller: HTMLElement,
    options: {
      readonly files: DataFiles;
      readonly open: Open;
      // The text of a selection as the clipboard gets it.
      readonly plain: (text: string) => string;
      readonly tell: (standing: Standing) => void;
      // Where the reader left this file, and where the reader goes now.
      readonly start: Place | null;
      readonly keep: (place: Place) => void;
    },
  ) {
    this.#scroller = scroller;
    this.#files = options.files;
    this.#open = options.open;
    this.#tell = options.tell;
    this.#keep = options.keep;
    this.#place = options.start ?? { page: 0, part: -1 };
    const { signal } = this.#ends;
    scroller.addEventListener("scroll", () => this.#scrolled(), { passive: true, signal });
    // An element that is taken out of the window and put back is at its top, and says nothing of it.
    scroller.addEventListener(
      "animationstart",
      ({ target }) => {
        if (target === scroller) this.#return();
      },
      { signal },
    );
    scroller.addEventListener(
      "copy",
      (event) => {
        const selected = getSelection()?.toString() ?? "";
        // The clipboard keeps what it has when nothing is selected, as it does everywhere else.
        if (selected === "") return;
        event.clipboardData?.setData("text/plain", options.plain(selected));
        event.preventDefault();
      },
      { signal },
    );
    followed(scroller, signal);
    wakesText(scroller, signal);
    dragsOverText(scroller, signal);
    handlesOverText(scroller, signal);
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
    this.#draw(data, { again: false });
  }

  // again says that the document on screen is of the same bytes, and stays as outdated as it is.
  #draw(data: Uint8Array, { again }: { readonly again: boolean }) {
    const turn = ++this.#turn;
    if (!again) clearTimeout(this.#waiting);
    this.#drop();
    const whole = isWhole(data);
    const refuse = (why: Refusal) => {
      if (turn !== this.#turn) return;
      this.#drop();
      if (again) return;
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
      this.#supply();
    };
    if (this.#shown === null) this.#tell({ kind: "opening" });
    else if (!again && !whole) return refuse("broken");
    const lacks: Opened["lacks"] = new Map();
    const lack = (what: Lack["what"], comes: boolean) => {
      lacks.set(what, comes && lacks.get(what) !== false);
      if (this.#shown?.lacks === lacks) this.#stands(this.#shown);
    };
    const dataFile = async (name: string) => {
      try {
        return await this.#files.read(name);
      } catch (error) {
        const comes = error instanceof Away;
        lack(name.startsWith("wasm/") ? "pictures" : "text", comes);
        if (comes)
          this.#files.arrives(name).then(
            () => {
              if (this.#shown?.lacks === lacks) {
                this.#shown.supplied = true;
                this.#supply();
              } else if (turn === this.#turn) this.#draw(data, { again: false });
            },
            () => undefined,
          );
        throw error;
      }
    };
    const opening = this.#open(data, { dataFile, leftOut: () => lack("pictures", false) });
    this.#next = { opening, pages: null };
    opening.pdf.then(
      (pdf) => {
        if (turn === this.#turn)
          this.#prepare(pdf, { data, opening, cut: !whole, lacks }, { again });
      },
      (error: unknown) => refuse(error instanceof Refused ? error.why : "broken"),
    );
  }

  // Draws the document on screen again with what it lacked, unless another one is about to take its place.
  #supply() {
    if (this.#shown?.supplied === true && this.#next === null)
      this.#draw(this.#shown.data, { again: true });
  }

  #stands({ outdated, cut, lacks }: Opened) {
    const all = [...lacks].map(([what, comes]) => ({ what, comes }));
    this.#tell({ kind: "shown", outdated, cut, lacks: all });
  }

  // Lays out the new document and has it draw what the reader will see. It takes the place of the one on screen once
  // that is drawn. The first document of a viewer has no one to wait for.
  #prepare(
    pdf: Pdf,
    known: Pick<Opened, "data" | "opening" | "cut" | "lacks">,
    { again }: { readonly again: boolean },
  ) {
    const pages: Pages = new Pages(pdf, {
      go: (goal) => this.#go(goal),
      changed: () => {
        if (pages === this.#shown?.pages) {
          if (this.#shown.goal !== null) this.#go(this.#shown.goal);
          this.#see(pages, this.#scroller.scrollTop);
        }
        if (pages !== this.#next?.pages) return;
        const before = this.#shown;
        const top = pages.topAt(this.#place, this.#scroller.clientHeight);
        if (top === null) return;
        this.#see(pages, top);
        if (before !== null && !pages.drawn) return;
        this.#next = null;
        const outdated = again && before?.outdated === true;
        this.#shown = { ...known, pages, outdated, supplied: false, goal: null };
        this.#scroller.replaceChildren(pages.node);
        this.#put(top);
        ends(before);
        this.#see(pages, top);
        this.#stands(this.#shown);
      },
    });
    this.#next = { opening: known.opening, pages };
    pages.fit(this.#scroller.clientWidth, devicePixelRatio);
    this.#seeShown();
  }

  // Two documents at a time have canvases for what the reader sees only.
  #see(pages: Pages, top: number) {
    const around = this.#shown === null || !this.#next?.pages;
    pages.look(top, this.#scroller.clientHeight, { around });
  }

  #seeShown() {
    if (this.#shown !== null) this.#see(this.#shown.pages, this.#scroller.scrollTop);
  }

  #put(top: number) {
    this.#scroller.scrollTop = top;
    this.#rest = this.#scroller.scrollTop;
  }

  #scrolled() {
    if (this.#shown === null || this.#scroller.clientHeight === 0) return;
    const { pages } = this.#shown;
    const { scrollTop } = this.#scroller;
    if (Math.abs(scrollTop - this.#rest) > 1) {
      this.#rest = scrollTop;
      this.#shown.goal = null;
      this.#moves(pages.rows.placeAt(scrollTop));
    }
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => this.#see(pages, this.#scroller.scrollTop));
  }

  #moves(place: Place) {
    this.#place = place;
    this.#keep(place);
  }

  // The reader stays at the same part of the same page when the space for the pages changes.
  #fit() {
    const { clientWidth } = this.#scroller;
    if (clientWidth === 0) return;
    this.#next?.pages?.fit(clientWidth, devicePixelRatio);
    if (this.#shown === null) return;
    this.#shown.pages.fit(clientWidth, devicePixelRatio);
    this.#return();
  }

  #return() {
    if (this.#shown === null || this.#scroller.clientHeight === 0) return;
    const { pages } = this.#shown;
    this.#put(pages.topAt(this.#place, this.#scroller.clientHeight) ?? this.#scroller.scrollTop);
    this.#see(pages, this.#scroller.scrollTop);
  }

  // The goal waits until the view can stand there, which takes the pages below it too.
  #go(goal: Place) {
    if (this.#shown === null) return;
    const { pages } = this.#shown;
    const place = pages.rows.placeOfDrawn(goal);
    const waits = pages.topAt(place, this.#scroller.clientHeight) === null;
    this.#shown.goal = waits ? goal : null;
    if (waits) return;
    this.#moves(place);
    this.#return();
  }

  #drop() {
    const pages = this.#next?.pages;
    ends(this.#next);
    this.#next = null;
    if (pages) this.#seeShown();
  }

  #end() {
    ends(this.#shown);
    this.#shown = null;
    this.#scroller.replaceChildren();
  }

  close() {
    this.#turn += 1;
    clearTimeout(this.#waiting);
    cancelAnimationFrame(this.#frame);
    this.#ends.abort();
    this.#sizes.disconnect();
    this.#end();
    this.#drop();
  }
}
