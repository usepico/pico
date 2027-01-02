const name = "pico-scrolled";

// What a view that scrolls inside itself, as a frame does, tells the tab around it: its reader scrolled it
// to this many pixels from its top. The element of the view emits it, and it bubbles up to the element that
// keeps the reader's place.
export const Scrolled = {
  name,
  emit: (from: Element, top: number) =>
    from.dispatchEvent(new CustomEvent<number>(name, { bubbles: true, detail: top })),
  topOf: (event: Event) => {
    const { detail } = event as CustomEvent<unknown>;
    return typeof detail === "number" && Number.isFinite(detail) ? detail : undefined;
  },
};
