import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { changedEvent, pluginsRecord, settingsRecord } from "./model/stored.ts";

const counts = {
  settings: () => settingsRecord.load().count,
  plugins: () => pluginsRecord.load().count,
};

// The mark of a page's tab: "unsaved" while the page counts unsaved changes, as VS Code and Theia mark a tab
// that has some. The count is the one the page's bar shows, which the page keeps in the window's session
// storage, so the mark is right from the first instant after a reload. The listener is on before the first
// read, so no change falls between the two.
export const unsaved = (page: keyof typeof counts): Stream.Stream<"unsaved" | null> =>
  Stream.callback<boolean>((queue) => {
    const read = () => Queue.offerUnsafe(queue, counts[page]() > 0);
    return Effect.acquireRelease(
      Effect.sync(() => {
        globalThis.addEventListener(changedEvent, read);
        read();
      }),
      () => Effect.sync(() => globalThis.removeEventListener(changedEvent, read)),
    );
  }).pipe(
    Stream.changes,
    Stream.map((marked) => (marked ? "unsaved" : null)),
  );
