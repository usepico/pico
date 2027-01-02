import type { Pdf } from "../document.ts";
import styles from "../view.module.css";
import { canvasOf, dropCanvas } from "./canvases.ts";
import { linksLayer } from "./links.ts";
import { partOf, selects } from "./selection.ts";
import { type Box, type Place, Rows, type Size } from "./rows.ts";

interface Page {
  readonly at: number;
  readonly node: HTMLElement;
  readonly size: Size;
  canvas: HTMLCanvasElement | null;
  // The pixels across of its last drawing. A canvas is stretched until the page is drawn again for another width.
  across: number;
  layers: HTMLElement | null;
  // The page cannot be drawn, which it says in the place of its canvas.
  broken: boolean;
}

// What is done for a page right now.
interface Work {
  readonly page: Page;
  readonly ends: AbortController;
}

// The sizes that are asked for at once. The worker answers them between the steps of a drawing.
const asked = 40;

// The canvases a document has at a time beside the one that is being drawn, unless more pages are in view. A page is at
// least 96 pixels high, so the height of the window bounds them. While a changed file is prepared, it and the document
// on screen have one for each page in view and no other.
const most = 12;

// The pixels that the pages around the view may take.
const ahead = 2 ** 26;

// Paper is white in every theme, and the theme has no color for it.
const paper = "#fff";

const pageError = "This page cannot be shown because it contains errors.";

const isBlank = ({ canvas, broken }: Page) => canvas === null && !broken;
const isBare = ({ canvas, layers }: Page) => canvas !== null && layers === null;

const away = (box: Box | undefined, from: number) =>
  box === undefined ? 0 : Math.abs(box.top + box.height / 2 - from);

// The pages of one document, drawn where the reader looks. It adds a page once its size and that of every page above
// it are known, so a page never moves for a later one.
export class Pages {
  readonly node = document.createElement("div");
  readonly rows = new Rows();
  readonly #pages: Array<Page> = [];
  readonly #pdf: Pdf;
  readonly #go: (goal: Place) => void;
  readonly #changed: () => void;
  #view = { top: 0, height: 0, around: false };
  #drawing: Work | null = null;
  #layering: Work | null = null;
  #ratio = 1;
  #closed = false;

  constructor(
    pdf: Pdf,
    // changed is called when pages were added and when one was drawn.
    { go, changed }: { readonly go: (goal: Place) => void; readonly changed: () => void },
  ) {
    this.#pdf = pdf;
    this.#go = go;
    this.#changed = changed;
    this.node.className = styles.pages ?? "";
    void this.#load();
  }

  // Whether the page is laid out, or the document ends before it and has all its pages.
  has(page: number) {
    return this.#pages.length > page || this.#pages.length === this.#pdf.pages;
  }

  // Where the view stands for a reader at this place, as far down as the document goes, or null while the pages in that
  // view are not laid out.
  topAt(place: Place, height: number) {
    if (!this.has(place.page)) return null;
    const top = this.rows.topOf(place);
    const lowest = Math.max(0, this.rows.height - height);
    return top <= lowest ? top : this.has(this.#pdf.pages) ? lowest : null;
  }

  // Whether every page in view has what it will show.
  get drawn() {
    return !this.#inView().some(isBlank);
  }

  async #load() {
    while (this.#pages.length < this.#pdf.pages && !this.#closed) {
      const from = this.#pages.length;
      const sizes = await Promise.all(
        Array.from({ length: Math.min(asked, this.#pdf.pages - from) }, (_, at) =>
          // A page whose size cannot be read is as large as the one before it. It says that it is broken when it is drawn.
          this.#pdf.size(from + at).catch(() => null),
        ),
      );
      if (this.#closed) return;
      const added = document.createDocumentFragment();
      for (const size of sizes) added.append(this.#add(size ?? this.#pages.at(-1)?.size).node);
      this.node.append(added);
      this.node.style.height = `${this.rows.height}px`;
      this.#changed();
    }
  }

  #add(size: Size = { width: 0, height: 0 }) {
    const at = this.#pages.length;
    const node = document.createElement("div");
    node.className = styles.page ?? "";
    node.dataset.testid = "pdf-ui/page";
    node.style.background = paper;
    node.role = "region";
    node.ariaLabel = `Page ${at + 1} of ${this.#pdf.pages}`;
    const page = { at, node, size, canvas: null, across: 0, layers: null, broken: false };
    this.rows.add(size);
    this.#pages.push(page);
    this.#lay(page);
    return page;
  }

  #lay({ at, node }: Page) {
    const box = this.rows.box(at);
    if (box === undefined) return;
    node.style.top = `${box.top}px`;
    node.style.width = `${box.width}px`;
    node.style.height = `${box.height}px`;
    const drawn = this.rows.drawn(at);
    node.style.setProperty("--drawn-width", `${drawn.width}px`);
    node.style.setProperty("--drawn-height", `${drawn.height}px`);
    node.style.setProperty("--drawn-scale", String(drawn.scale));
  }

  fit(space: number, ratio: number) {
    this.#ratio = ratio;
    this.rows.fit(space, ratio);
    for (const page of this.#pages) this.#lay(page);
    this.node.style.height = `${this.rows.height}px`;
  }

  // The reader now sees this part of the pages. Pages far from it let their canvases go, and so do those around it
  // when around is false.
  look(top: number, height: number, { around }: { readonly around: boolean }) {
    this.#view = { top, height, around };
    const wanted = new Set(this.#wanted());
    for (const page of this.#pages) if (!wanted.has(page)) this.#release(page);
    if (this.#drawing !== null && !wanted.has(this.#drawing.page)) this.#drawing.ends.abort();
    this.#work();
  }

  #between(from: number, to: number) {
    return this.rows.between(from, to).flatMap((at) => this.#pages[at] ?? []);
  }

  #inView() {
    return this.#between(this.#view.top, this.#view.top + this.#view.height);
  }

  // The pages in view, and then those around it, nearest first.
  #wanted() {
    const inView = this.#inView();
    const { top, height, around: more } = this.#view;
    if (!more) return inView;
    const wanted = [...inView];
    const middle = top + height / 2;
    let left = ahead;
    const around = this.#between(top - height, top + 2 * height)
      .filter((page) => !inView.includes(page))
      .toSorted((a, b) => away(this.rows.box(a.at), middle) - away(this.rows.box(b.at), middle))
      .slice(0, Math.max(0, most - inView.length));
    for (const page of around) {
      const { width, height: tall } = this.#pixels(page);
      left -= width * tall;
      if (left < 0) break;
      wanted.push(page);
    }
    return wanted;
  }

  #pixels({ at }: Page): Size {
    const box = this.rows.box(at);
    return {
      width: Math.round((box?.width ?? 0) * this.#ratio),
      height: Math.round((box?.height ?? 0) * this.#ratio),
    };
  }

  #release(page: Page) {
    if (page.canvas !== null) dropCanvas(page.canvas);
    page.canvas = null;
    // A selection that reaches into the page would end with its text.
    if (page.layers !== null && !selects(page.layers)) this.#strip(page);
  }

  #strip(page: Page) {
    page.layers?.remove();
    page.layers = null;
    if (this.#layering?.page !== page) return;
    this.#layering.ends.abort();
    this.#layering = null;
  }

  #work() {
    if (this.#closed) return;
    const inView = this.#inView();
    const wanted = this.#wanted();
    const isStale = (page: Page) =>
      page.canvas !== null && page.across !== this.#pixels(page).width;
    if (this.#drawing === null) {
      const next =
        inView.find(isBlank) ??
        inView.find(isStale) ??
        wanted.find(isBlank) ??
        wanted.find(isStale);
      if (next !== undefined) void this.#draw(next);
    }
    const bare = inView.find(isBare);
    const layered = this.#layering?.page;
    // A dense page that the reader went past has its text after that of the pages in view.
    if (
      bare !== undefined &&
      layered?.layers &&
      !inView.includes(layered) &&
      !selects(layered.layers)
    )
      this.#strip(layered);
    if (this.#layering === null) {
      const next = bare ?? wanted.find(isBare);
      if (next !== undefined) void this.#layer(next);
    }
  }

  async #draw(page: Page) {
    const { width, height } = this.#pixels(page);
    const canvas = canvasOf(width, height);
    canvas.className = styles.canvas ?? "";
    const ends = new AbortController();
    this.#drawing = { page, ends };
    const whole = await this.#pdf.draw(page.at, canvas, ends.signal).then(
      () => true,
      () => false,
    );
    this.#drawing = null;
    const cancelled = ends.signal.aborted;
    if (cancelled || this.#closed || !whole) dropCanvas(canvas);
    if (this.#closed) return;
    if (!cancelled) {
      if (page.canvas !== null) dropCanvas(page.canvas);
      page.canvas = whole ? canvas : null;
      page.across = width;
      if (whole) page.node.prepend(canvas);
      else this.#breaks(page);
      this.#changed();
    }
    this.#work();
  }

  #breaks(page: Page) {
    page.broken = true;
    page.node.style.background = "";
    const line = document.createElement("p");
    line.className = styles.broken ?? "";
    line.textContent = pageError;
    page.node.append(line);
  }

  // The layers are in the page while the text comes, so that each frame lays out only what is new.
  async #layer(page: Page) {
    const ends = new AbortController();
    this.#layering = { page, ends };
    const layers = document.createElement("div");
    layers.className = styles.layers ?? "";
    page.layers = layers;
    page.node.append(layers);
    const links = await this.#pdf.links(page.at).catch(() => []);
    if (ends.signal.aborted) return;
    // Without a break, the first word of a page is one word with the text before the page, and is selected with it.
    layers.append(linksLayer(links, this.#go), document.createElement("br"));
    const part = (words: string) => {
      const text = partOf(layers, words);
      layers.append(text);
      return text;
    };
    await this.#pdf.text(page.at, part, ends.signal).catch(() => undefined);
    if (ends.signal.aborted) return;
    this.#layering = null;
    this.#work();
  }

  close() {
    this.#closed = true;
    this.#drawing?.ends.abort();
    this.#layering?.ends.abort();
    for (const { canvas } of this.#pages) if (canvas !== null) dropCanvas(canvas);
    this.#pages.length = 0;
  }
}
