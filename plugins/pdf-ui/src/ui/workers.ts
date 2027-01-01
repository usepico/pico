import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
// @ts-ignore -- pdfjs-dist has no types for it, which a plugin of the user's is not told
// oxlint-disable-next-line import/default -- a page build copies the file as it is and gives its address.
import workerFile from "pdfjs-dist/legacy/build/pdf.worker.min.mjs" with { type: "file" };

const started = () => new Worker(new URL(String(workerFile), import.meta.url), { type: "module" });

// pdf.js is loaded with the first PDF that is opened.
export const loaded = () => Promise.all([import("./viewer.ts"), import("./pdfjs.ts")]);

// The workers that pdf.js parses in, one for each document. A worker takes about 0.2 s to start, as long as pico
// takes to send a file, so a view starts its first one while it waits for the bytes, and loads pdf.js.
export class Workers extends Context.Service<Workers, { readonly take: () => Worker }>()(
  "pico/pdf-ui/Workers",
) {
  static readonly layer = Layer.effect(
    Workers,
    Effect.gen(function* () {
      let spare: Worker | undefined;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          spare = started();
          void loaded();
        }),
        () => Effect.sync(() => spare?.terminate()),
      );
      return {
        take: () => {
          const worker = spare ?? started();
          spare = undefined;
          return worker;
        },
      };
    }),
  );
}
