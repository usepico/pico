import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { paint, type PaintUnit, type Syntax } from "@usepico/highlight";
import type { DiffRow } from "../api.ts";
import styles from "./diff.module.css";

export const rowHeight = 19.8;
const gapHeight = 9;
const chunkRows = 100;

export type Hunks = ReadonlyArray<ReadonlyArray<DiffRow>>;

const changedClass: Readonly<Record<Syntax, string>> = {
  keyword: styles.keyword ?? "",
  string: styles.string ?? "",
  comment: styles.comment ?? "",
  function: styles.function ?? "",
  number: styles.number ?? "",
  type: styles.type ?? "",
  variable: styles.variable ?? "",
  punctuation: styles.punctuation ?? "",
  inserted: styles.inserted ?? "",
  deleted: styles.deleted ?? "",
};

const draw = (container: HTMLElement, hunks: Hunks, lang: string) => {
  const units: Array<PaintUnit> = [];
  const texts: Array<string> = [];
  let chunk: HTMLElement | undefined;
  let height = 0;
  let inChunk: Array<PaintUnit["pieces"][number]> = [];
  const close = () => {
    if (chunk === undefined) return;
    chunk.style.height = `${height}px`;
    units.push({ element: chunk, pieces: inChunk });
    chunk = undefined;
  };
  const place = (element: HTMLElement, tall: number, items: PaintUnit["pieces"]) => {
    if (chunk === undefined) {
      chunk = document.createElement("div");
      chunk.className = styles.chunk ?? "";
      container.append(chunk);
      height = 0;
      inChunk = [];
    }
    chunk.append(element);
    height += tall;
    inChunk.push(...items);
    if (chunk.childElementCount >= chunkRows) close();
  };
  for (const [index, hunk] of hunks.entries()) {
    if (index > 0) {
      const gap = document.createElement("div");
      gap.className = styles.gap ?? "";
      gap.setAttribute("role", "separator");
      place(gap, gapHeight, []);
    }
    const old: Array<string> = [];
    const next: Array<string> = [];
    let oldLength = 0;
    let newLength = 0;
    const source = texts.length;
    for (const { sign, line, text } of hunk) {
      const row = document.createElement(sign === "+" ? "ins" : sign === "-" ? "del" : "div");
      row.className = styles.row ?? "";
      row.dataset["testid"] = "diff-ui/row";
      row.dataset["sign"] = sign;
      row.dataset["line"] = String(line);
      const signElement = document.createElement("span");
      signElement.className = styles.sign ?? "";
      signElement.textContent = sign;
      const code = document.createElement("span");
      code.textContent = text;
      row.append(signElement, code);
      const piece =
        sign === "-"
          ? { target: code, source, start: oldLength, end: oldLength + text.length }
          : { target: code, source: source + 1, start: newLength, end: newLength + text.length };
      if (sign !== "+") {
        old.push(text);
        oldLength += text.length + 1;
      }
      if (sign !== "-") {
        next.push(text);
        newLength += text.length + 1;
      }
      place(row, rowHeight, [sign === " " ? piece : { ...piece, classes: changedClass }]);
    }
    texts.push(old.length === 0 ? "" : `${old.join("\n")}\n`);
    texts.push(next.length === 0 ? "" : `${next.join("\n")}\n`);
  }
  close();
  return lang === "" ? () => {} : paint(container, lang, texts, units);
};

// The rows are built here, in chunks of a hundred, and not as children of the view: the view
// would compare and render each of up to tens of thousands of rows again at each update.
export const Rows = Mount.make(
  "pico/diff-ui/Rows",
  { args: { hunks: Schema.Unknown, lang: Schema.String } },
  (container: HTMLDivElement, _first, changes) =>
    Effect.gen(function* () {
      let stop = () => {};
      yield* Effect.addFinalizer(() => Effect.sync(() => stop()));
      yield* changes.pipe(
        Stream.runForEach(({ hunks, lang }) =>
          Effect.sync(() => {
            stop();
            container.replaceChildren();
            stop = draw(container, hunks as Hunks, lang);
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
