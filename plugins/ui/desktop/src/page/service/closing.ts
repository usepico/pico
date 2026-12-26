import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DraftStore } from "@usepico/ui-page/front-end";
import { pageWritten, writeLimit } from "../../launch.ts";
import { LayoutStore } from "./layout-store.ts";

// Ends once the page has written all it keeps on the device.
const written = Effect.gen(function* () {
  const layout = yield* LayoutStore;
  const drafts = yield* DraftStore;
  return Effect.all([layout.written, drafts.written], { concurrency: "unbounded", discard: true });
});

// The same, but no later than a close waits for it.
export const pageKept = Effect.map(written, (all) =>
  Effect.ignore(Effect.timeout(all, writeLimit)),
);

// Answers the main process, which asks before it closes the window: a window that closes ends the
// database worker, also with writes it was handed.
export const Closing = Layer.effectDiscard(
  Effect.gen(function* () {
    const all = yield* written;
    yield* Effect.acquireRelease(
      Effect.map(Effect.context(), (services) =>
        Object.assign(globalThis, {
          [pageWritten]: () => Effect.runPromiseWith(services)(all),
        }),
      ),
      () => Effect.sync(() => Reflect.deleteProperty(globalThis, pageWritten)),
    );
  }),
);
