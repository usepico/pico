import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { at, type Pico, session, workspaceId } from "./page.ts";

export const now = at(2026, 12, 31, 12, 0);
export const harbor = { id: workspaceId(1), name: "harbor", archived: false };
export const lantern = { id: workspaceId(2), name: "lantern", archived: true };

export const ids = {
  speed: session(1),
  review: session(2),
  notes: session(3),
  plan: session(4),
  maps: session(5),
  fresh: session(6, at(2026, 12, 31, 9, 0)),
  child: session(7),
};

export const seeded = (pico: Pico) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    yield* pico.seed(
      [
        [ids.speed, "Speed up the search page", now - 12 * 60_000, false, harbor.id],
        [ids.review, "Review the cache change", at(2026, 12, 30, 10), true, harbor.id],
        [ids.notes, "Draft release notes", at(2026, 12, 22, 15), false, null],
        [ids.plan, "Plan the move", at(2026, 11, 3, 9), false, lantern.id],
        [ids.maps, "Compare map libraries", at(2025, 8, 5, 9), true, harbor.id],
        [ids.fresh, null, null, false, null],
        [ids.child, "A child session", now - 60_000, false, null],
      ],
      [harbor, lantern],
    );
    yield* pico.children([{ parent: ids.speed, child: ids.child }]);
  });
