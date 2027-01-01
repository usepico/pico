import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DraftStore, PlaceStore } from "@usepico/ui-page/front-end";
import { pageWritten, writeLimit } from "../../launch.ts";
import { LayoutStore } from "./layout-store.ts";

// Ends once the page has written all it keeps on the device. The layout may change while an image of a
// draft is still being read, and is written only here, while a page that goes hands over its last texts.
const written = Effect.map(
  Effect.all([LayoutStore, DraftStore, PlaceStore]),
  ([layout, drafts, places]) =>
    Effect.andThen(places.written, Effect.andThen(drafts.written, layout.written)),
);

// The same, but no later than a close waits for it.
export const pageKept = Effect.map(written, (all) =>
  Effect.ignore(Effect.timeout(all, writeLimit)),
);

// Leaves the field that has the focus, as a click elsewhere would, so that a name being typed in it is kept.
const leaveField = Effect.promise(async () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await new Promise<void>((resolve) => queueMicrotask(resolve));
});

// Answers the main process, which asks before it closes the window: a window that closes ends the
// database worker, also with writes it was handed.
export const Closing = Layer.effectDiscard(
  Effect.gen(function* () {
    const all = yield* written;
    yield* Effect.acquireRelease(
      Effect.map(Effect.context(), (services) =>
        Object.assign(globalThis, {
          [pageWritten]: () => Effect.runPromiseWith(services)(Effect.andThen(leaveField, all)),
        }),
      ),
      () => Effect.sync(() => Reflect.deleteProperty(globalThis, pageWritten)),
    );
  }),
);
