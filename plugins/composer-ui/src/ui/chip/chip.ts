import * as Effect from "effect/Effect";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { parseMentions } from "@usepico/mentions/api";
import { OpenLink } from "@usepico/ui/client";
import styles from "./chip.module.css";

const chipClass = styles.chip ?? "";

const chipAttributes = (label: string) => ({
  "data-mention": "",
  "data-testid": "composer-ui/chip",
  dir: "auto",
  role: "img",
  "aria-label": label,
});

const shownLength = 32;

// The name a chip shows. A long one is cut, since a chip that cuts it by its width has no baseline to sit on the line.
const shownName = (label: string) => {
  const letters = Array.from(label);
  return letters.length <= shownLength
    ? label
    : `${letters.slice(0, shownLength - 1).join("")}\u2026`;
};

// The drawing of a mention in the message field.
export const chipSpec = (label: string) =>
  [
    "span",
    { class: chipClass, ...chipAttributes(label), contenteditable: "false" },
    `@${shownName(label)}`,
  ] as const;

// The text of a message with a chip in place of each mention it holds, drawn the same as in the field. A chip
// keeps its marker, which the copy of a selection across it gives. It opens what a plugin claims for the
// mention through the links hook, and stays gray and inert otherwise.
export const withChips = <Msg>(h: Html.H<Msg>, text: string, key: string) => {
  const pieces: Array<
    string | { readonly label: string; readonly marker: string; readonly href: string }
  > = [];
  let at = 0;
  for (const { start, end, label, href } of parseMentions(text)) {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push({ label, marker: text.slice(start, end), href });
    at = end;
  }
  if (at < text.length) pieces.push(text.slice(at));
  return pieces.map((piece, index) => {
    if (typeof piece === "string") return piece;
    return OpenLink(h, {
      key: `${key} chip ${index}`,
      props: { href: piece.href, base: null, plain: "reveal" },
      view: (opener) => {
        let label = h.span.class(styles.label);
        for (const [name, value] of Object.entries({
          ...chipAttributes(piece.label),
          "data-marker": piece.marker,
        }))
          label = label.attr(name, value);
        return opener
          .frame(h.span)
          .attr("data-testid", "composer-ui/chip-frame")
          .class(chipClass, opener.claimed && styles.opens)
          .children(opener.link(label).children(`@${shownName(piece.label)}`));
      },
    });
  });
};

// The browser's own, which the types this package is checked with leave out.
interface Copied {
  readonly clipboardData: { readonly setData: (type: "text/plain", data: string) => void } | null;
  readonly preventDefault: () => void;
}
interface Fragment {
  readonly textContent: string | null;
  readonly querySelectorAll: (selector: string) => Iterable<{
    readonly getAttribute: (name: string) => string | null;
    readonly replaceWith: (text: string) => void;
  }>;
}
interface Copyable {
  readonly ownerDocument: {
    readonly getSelection: () => {
      readonly rangeCount: number;
      readonly isCollapsed: boolean;
      readonly getRangeAt: (index: number) => {
        readonly commonAncestorContainer: unknown;
        readonly cloneContents: () => Fragment;
      };
    } | null;
  };
  readonly contains: (node: never) => boolean;
  readonly addEventListener: (type: "copy", listener: (event: Copied) => void) => void;
  readonly removeEventListener: (type: "copy", listener: (event: Copied) => void) => void;
}

// A copy of text drawn by withChips gives the markers of the chips it covers, so that pasting it in a message
// field gives the chips back. A selection that leaves the element or covers no chip is copied as the browser does.
export const CopiedChips = Mount.make("pico/composer-ui/CopiedChips", {}, (node: Copyable) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const listener = (event: Copied) => {
        const selection = node.ownerDocument.getSelection();
        if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return;
        const range = selection.getRangeAt(0);
        if (!node.contains(range.commonAncestorContainer as never)) return;
        const copy = range.cloneContents();
        const chips = [...copy.querySelectorAll("[data-marker]")];
        if (chips.length === 0) return;
        for (const chip of chips) chip.replaceWith(chip.getAttribute("data-marker") ?? "");
        event.clipboardData?.setData("text/plain", copy.textContent ?? "");
        event.preventDefault();
      };
      node.addEventListener("copy", listener);
      return listener;
    }),
    (listener) => Effect.sync(() => node.removeEventListener("copy", listener)),
  ).pipe(Effect.andThen(Effect.never)),
);
