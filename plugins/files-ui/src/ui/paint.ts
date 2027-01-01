import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { paint } from "@usepico/highlight";
import styles from "./files.module.css";

const chunkSize = 2048;

const chunked = (text: string) => {
  const chunks: Array<{ element: HTMLSpanElement; start: number; end: number }> = [];
  for (let start = 0; start < text.length;) {
    const newline =
      start + chunkSize < text.length ? text.indexOf("\n", start + chunkSize - 1) : -1;
    const end = newline === -1 ? text.length : newline + 1;
    const element = document.createElement("span");
    element.className = styles.chunk ?? "";
    element.dataset["testid"] = "files-ui/chunk";
    element.textContent = text.slice(start, end);
    chunks.push({ element, start, end });
    start = end;
  }
  return chunks;
};

const show = (pre: HTMLPreElement, lang: string, text: string) => {
  const chunks = chunked(text);
  pre.replaceChildren(...chunks.map(({ element }) => element));
  return paint(
    pre,
    lang,
    [text],
    chunks.map(({ element, start, end }) => ({
      element,
      pieces: [{ target: element, source: 0, start, end }],
    })),
  );
};

export const Paint = Mount.make(
  "pico/files-ui/Paint",
  { args: { lang: Schema.String, text: Schema.String } },
  (pre: HTMLPreElement, _first, changes) =>
    Effect.gen(function* () {
      let stop = () => {};
      yield* Effect.addFinalizer(() => Effect.sync(() => stop()));
      yield* changes.pipe(
        Stream.runForEach(({ lang, text }) =>
          Effect.sync(() => {
            stop();
            stop = show(pre, lang, text);
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
