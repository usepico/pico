import * as Stream from "effect/Stream";
import { changedEvent, pluginsRecord, settingsRecord } from "./model/stored.ts";

const counts = {
  settings: () => settingsRecord.load().count,
  plugins: () => pluginsRecord.load().count,
};

// The title of a page's tab: its name, with "● " before it while the page counts unsaved changes, as VS Code
// and Theia mark a tab that has some. The count is the one the page's bar shows, which the page keeps in the
// window's session storage, so the title is right from the first instant after a reload.
export const tabTitle = (page: keyof typeof counts, name: string): Stream.Stream<string> =>
  Stream.make(undefined).pipe(
    Stream.concat(Stream.fromEventListener(globalThis, changedEvent)),
    Stream.map(() => counts[page]() > 0),
    Stream.changes,
    Stream.map((marked) => (marked ? `● ${name}` : name)),
  );
