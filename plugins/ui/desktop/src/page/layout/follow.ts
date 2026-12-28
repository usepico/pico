import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type Draft, Drafts } from "@usepico/ui/client";
import type { TabRoots } from "@usepico/ui-page/roots";
import { followed, type Tab } from "@usepico/ui-page/tab";
import { focusIn, refocus } from "./focus.ts";
import { type Space, tabOf } from "./space.ts";

// A tab of a draft that moved to another id shows the draft at its new id, in the place it had, also
// when the window was closed between the move and the layout's write.
export const followDrafts = (window: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly titles: { readonly show: (id: string, tab: Tab) => void };
  readonly roots: TabRoots;
  readonly save: () => void;
  readonly closed: { readonly follow: (from: Draft["session"], to: Draft["session"]) => void };
}) =>
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    yield* Stream.runForEach(drafts.moves, ({ from, to }) =>
      Effect.gen(function* () {
        window.closed.follow(from, to);
        for (const space of window.spaces())
          for (const panel of space.api.panels) {
            const tab = Option.flatMap(tabOf(panel), (shown) =>
              Option.fromNullishOr(followed(shown, from, to)),
            );
            if (Option.isNone(tab)) continue;
            panel.api.updateParameters(tab.value);
            window.titles.show(panel.id, tab.value);
            const content = window.roots.elementOf(panel.id);
            const had = focusIn(content);
            yield* window.roots.show(panel.id, tab.value);
            if (had !== undefined) yield* refocus(content, had);
            window.save();
          }
      }),
    );
  });
