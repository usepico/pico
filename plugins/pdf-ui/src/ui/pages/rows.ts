export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Box extends Size {
  readonly top: number;
}

// Where a reader is: a page by its index, and how much of that page's height lies above the top of the view. It is
// a little below 0 in the gap above the page.
export interface Place {
  readonly page: number;
  readonly part: number;
}

export const gap = 12;

// A PDF may give any number as the size of a page. One that is no size counts as US Letter, as pdf.js has it, and
// the height drawn is kept within what a canvas and a scroller can show.
const letter: Size = { width: 612, height: 792 };
const lowest = 96;
const highestByWidth = 200;

const isLength = (value: number) => Number.isFinite(value) && value > 0;

const heightOf = ({ width, height }: Size, across: number) =>
  isLength(width) && isLength(height)
    ? Math.min(Math.max((height / width) * across, lowest), highestByWidth * across)
    : (letter.height / letter.width) * across;

// The pages of a document under each other, all as wide as the space for them. Every length is a whole number of
// device pixels, so a canvas of that many pixels is drawn without a blur.
export class Rows {
  readonly #sizes: Array<Size> = [];
  #boxes: Array<Box> = [];
  #across = 0;
  #ratio = 1;

  get count() {
    return this.#sizes.length;
  }

  get height() {
    const last = this.#boxes.at(-1);
    return last === undefined ? 0 : last.top + last.height + gap;
  }

  #whole(length: number) {
    return Math.max(1, Math.round(length * this.#ratio)) / this.#ratio;
  }

  add(size: Size) {
    this.#sizes.push(size);
    this.#boxes.push({
      top: this.#boxes.length === 0 ? gap : this.height,
      width: this.#across,
      height: this.#whole(heightOf(size, this.#across)),
    });
  }

  // Lays the pages out for a space this wide, on a screen with this many device pixels in a CSS pixel.
  fit(space: number, ratio: number) {
    this.#ratio = ratio;
    this.#across = Math.max(1, Math.floor((space - 2 * gap) * ratio)) / ratio;
    this.#boxes = [];
    for (const size of this.#sizes.splice(0)) this.add(size);
  }

  box(page: number): Box | undefined {
    return this.#boxes[page];
  }

  // The first page that ends below top.
  #at(top: number) {
    let low = 0;
    let high = this.#boxes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const { top: start, height } = this.#boxes[middle] as Box;
      if (start + height <= top) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // The pages that are at least partly between two heights.
  between(from: number, to: number): ReadonlyArray<number> {
    const found: Array<number> = [];
    for (let page = this.#at(from); (this.#boxes[page]?.top ?? to) < to; page++) found.push(page);
    return found;
  }

  placeAt(top: number): Place {
    const page = Math.min(this.#at(top), Math.max(0, this.count - 1));
    const box = this.#boxes[page];
    return { page, part: box === undefined ? 0 : (top - box.top) / box.height };
  }

  // A page as large as it is drawn, which leaves the rest of a box of another shape white.
  drawn(page: number): { readonly width: number; readonly height: number; readonly scale: number } {
    const box = this.#boxes[page];
    const size = this.#sizes[page];
    if (box === undefined || size === undefined) return { width: 0, height: 0, scale: 0 };
    const scale = Math.min(box.width / size.width, box.height / size.height);
    return { width: size.width * scale, height: size.height * scale, scale };
  }

  // A page past the last one is below it.
  topOf({ page, part }: Place): number {
    const box = this.#boxes[page];
    return box === undefined ? this.height : Math.max(0, box.top + part * box.height);
  }

  // The part that is given is one of the drawing, and not of the page's box.
  placeOfDrawn({ page, part }: Place): Place {
    const box = this.#boxes[page];
    return { page, part: box === undefined ? 0 : (part * this.drawn(page).height) / box.height };
  }
}
