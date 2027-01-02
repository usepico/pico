import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { SessionId } from "@usepico/transcript/api";
import { Lines } from "@usepico/ui/client";

// What a screen reader is told of the turn that just happened. The region is made here and stays with the
// conversation: the pager that was pressed is drawn again with the rows, and a node that is new says nothing.
export const announcing = (scroller: HTMLElement, session: SessionId) =>
  Effect.gen(function* () {
    const lines = yield* Lines;
    const region = document.createElement("span");
    region.setAttribute("aria-live", "polite");
    region.setAttribute("data-testid", "conversation-ui/announcement");
    region.style.cssText =
      "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
    (scroller.parentElement ?? scroller).append(region);
    yield* Effect.addFinalizer(() => Effect.sync(() => region.remove()));
    yield* Stream.runForEach(
      lines.of(session).pipe(
        Stream.map((line) => line.announcement ?? ""),
        Stream.catch(() => Stream.empty),
      ),
      // Every turn is said. A line comes once for each turn, and a live region says nothing when its text is set to
      // what it holds, so the text goes into a node of its own each time.
      (text) =>
        Effect.sync(() => {
          if (text === "") return region.replaceChildren();
          const said = document.createElement("span");
          said.textContent = text;
          region.replaceChildren(said);
        }),
    );
  });
