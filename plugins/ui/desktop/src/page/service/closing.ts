import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DraftStore } from "@usepico/ui-page/front-end";
import { pageWritten } from "../../launch.ts";
import { LayoutStore } from "./layout-store.ts";

// Answers the main process, which asks before it closes the window, once the page has written all it
// keeps: a window that closes ends the database worker, also with writes it was handed.
export const Closing = Layer.effectDiscard(
  Effect.gen(function* () {
    const layout = yield* LayoutStore;
    const drafts = yield* DraftStore;
    const written = Effect.all([layout.written, drafts.written], {
      concurrency: "unbounded",
      discard: true,
    });
    yield* Effect.acquireRelease(
      Effect.map(Effect.context(), (services) =>
        Object.assign(globalThis, {
          [pageWritten]: () => Effect.runPromiseWith(services)(written),
        }),
      ),
      () => Effect.sync(() => Reflect.deleteProperty(globalThis, pageWritten)),
    );
  }),
);
