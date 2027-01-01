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
  // Draws the page into the whole canvas. It rejects once the signal is aborted and when the page cannot be drawn.
  readonly draw: (page: number, canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<void>;
  // Writes the text of the page into as many elements as it asks for, one in a frame. Each ask gives the words that go
  // into the element.
  readonly text: (
    page: number,
    part: (words: string) => HTMLElement,
    signal: AbortSignal,
  ) => Promise<void>;
  readonly links: (page: number) => Promise<ReadonlyArray<Link>>;
}

export interface Opening {
  // Rejects with Refused.
  readonly pdf: Promise<Pdf>;
  // Ends the worker and lets the fonts and the pictures of the document go, at once and whatever it does.
  readonly close: () => void;
}
