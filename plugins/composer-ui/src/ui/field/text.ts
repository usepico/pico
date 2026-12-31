import { Schema, Slice } from "prosemirror-model";
import type { Node } from "prosemirror-model";
import { chipSpec } from "../chip/chip.ts";
import { parseMentions } from "@usepico/mentions/api";

const schema = new Schema({
  nodes: {
    doc: { content: "line+" },
    line: {
      content: "(text | mention)*",
      toDOM: () => ["p", 0],
      parseDOM: ["p", "div", "li", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"].map(
        (tag) => ({ tag }),
      ),
    },
    text: {},
    mention: {
      group: "inline",
      inline: true,
      atom: true,
      selectable: false,
      attrs: { label: {}, marker: {} },
      toDOM: (node) => chipSpec(String(node.attrs.label)),
    },
  },
});

// The marker as it was written, so that showing a text never changes it.
const markerOf = (node: Node) => String(node.attrs.marker);

const inlineOf = (line: string) => {
  const nodes: Array<Node> = [];
  let at = 0;
  for (const { start, end, label } of parseMentions(line)) {
    if (start > at) nodes.push(schema.text(line.slice(at, start)));
    nodes.push(schema.node("mention", { label, marker: line.slice(start, end) }));
    at = end;
  }
  if (at < line.length) nodes.push(schema.text(line.slice(at)));
  return nodes;
};

// What a textarea's value holds of pasted text: its line breaks are \n.
const lines = (text: string) => normalized(text).split("\n");

export const docOf = (text: string) =>
  schema.node(
    "doc",
    null,
    lines(text).map((line) => schema.node("line", null, inlineOf(line))),
  );

export const sliceOf = (text: string) => new Slice(docOf(text).content, 1, 1);

export const textOf = (doc: Node) => doc.textBetween(0, doc.content.size, "\n", markerOf);

export const textOfSlice = (slice: Slice) =>
  slice.content.textBetween(0, slice.content.size, "\n", markerOf);

// A line's text with one character for each chip, so that an offset of it is a position of the line.
export const lineOf = (line: Node) => line.textBetween(0, line.content.size, undefined, "\uFFFC");

// The number of characters of the field's value before a position of the document.
export const offsetAt = (doc: Node, pos: number) => doc.textBetween(0, pos, "\n", markerOf).length;

// The position of the document that sits after `offset` characters of the field's value.
export const posAt = (doc: Node, offset: number) => {
  let rest = offset;
  let start = 1;
  for (const line of doc.children) {
    const length = line.textBetween(0, line.content.size, "\n", markerOf).length;
    if (rest <= length) {
      let at = 0;
      let pos = start;
      for (const child of line.children) {
        const width = child.isText ? child.nodeSize : markerOf(child).length;
        if (child.isText ? rest <= at + width : rest <= at)
          return child.isText ? pos + rest - at : pos;
        if (!child.isText && rest < at + width) return rest - at < width / 2 ? pos : pos + 1;
        at += width;
        pos += child.nodeSize;
      }
      return pos;
    }
    rest -= length + 1;
    start += line.nodeSize;
  }
  return doc.content.size - 1;
};

const outsideMarkers = (text: string, at: number) => {
  const inside = parseMentions(text).find(({ start, end }) => start < at && at < end);
  return inside === undefined
    ? at
    : at - inside.start <= inside.end - at
      ? inside.start
      : inside.end;
};

// Where the caret goes when the text under it changes, as a textarea whose value the page sets keeps it:
// an end of the selection stays with the unchanged text before it, else after it, and else keeps its offset.
// An offset that falls inside a marker of the next text moves to the nearer side of its chip.
export const offsetIn = (current: string, next: string, offset: number) =>
  outsideMarkers(next, offsetBetween(current, next, offset));

const offsetBetween = (current: string, next: string, offset: number) => {
  const max = Math.min(current.length, next.length);
  let prefix = 0;
  while (prefix < max && current.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix++;
  if (offset <= prefix) return offset;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    current.charCodeAt(current.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)
  )
    suffix++;
  const fromEnd = current.length - offset;
  return fromEnd <= suffix ? next.length - fromEnd : Math.min(offset, next.length - suffix);
};

// A textarea's value holds the line breaks of a text as \n.
const normalized = (text: string) => text.replace(/\r\n?/gu, "\n");

// Whether the field takes the text the draft shows. `latest` is the number of the last change the editor
// reported and `seen` the number of the last of them the draft holds: the draft is older than the typing
// while seen < latest, and is the truth once seen === latest.
export const takesDraft = (latest: number, seen: number, current: string, shown: string) =>
  seen >= latest && normalized(shown) !== current;

// Where iOS puts the caret of a tap that falls inside a word of letters: at the start of the word when the tap is
// in its first fifth, else at its end. A word of ideographs has no such stop, the caret goes to the character
// edge nearest the tap, as in a textarea.
export const snappedToWord = (line: string, offset: number) => {
  for (const { segment, index, isWordLike } of new Intl.Segmenter(undefined, {
    granularity: "word",
  }).segment(line)) {
    const end = index + segment.length;
    if (
      isWordLike === true &&
      index < offset &&
      offset < end &&
      !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(segment)
    )
      return (offset - index) / segment.length < 0.2 ? index : end;
  }
  return offset;
};
