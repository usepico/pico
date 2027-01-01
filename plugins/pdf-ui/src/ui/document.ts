import type { Size } from "./pages/rows.ts";

export type Refusal = "protected" | "broken" | "empty";

export class Refused extends Error {
  readonly why: Refusal;
  constructor(why: Refusal, cause?: unknown) {
    super(why, { cause });
    this.why = why;
  }
}

// A rectangle in fractions of the page, as it is shown.
interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type Goal =
  | { readonly kind: "web"; readonly href: string }
  | { readonly kind: "page"; readonly page: number; readonly part: number };

export interface Link {
  readonly area: Area;
  readonly goal: Goal;
}

export interface Pdf {
  readonly pages: number;
  readonly size: (page: number) => Promise<Size>;
  // Draws the page into the whole canvas. done rejects when cancel was called and when the page cannot be drawn.
  readonly draw: (
    page: number,
    canvas: HTMLCanvasElement,
  ) => { readonly done: Promise<void>; readonly cancel: () => void };
  readonly text: (page: number, into: HTMLElement) => Promise<void>;
  readonly links: (page: number) => Promise<ReadonlyArray<Link>>;
  // Lets the worker, the fonts and the pictures of the document go, also while a page is drawn.
  readonly close: () => Promise<void>;
}
