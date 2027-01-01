import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { TabPlace } from "@usepico/ui/client";
import { Scrolled } from "./scrolled.ts";

// What a FilePage keeps for its tab: for each view that shows the file, how far its reader scrolled it.
// A file that another view or another path shows in the same tab, as a page embedded in another plugin's
// tab may, reads nothing of it.
const Kept = Schema.Struct({
  views: Schema.Record(Schema.String, Schema.Struct({ path: Schema.String, top: Schema.Finite })),
});
const decodeKept = Schema.decodeUnknownOption(Kept);

export const topOf = (value: Schema.Json | null, viewer: string, path: string) => {
  const view = Option.getOrUndefined(decodeKept(value))?.views[viewer];
  return view?.path === path ? view.top : null;
};

// Restores the place this tab kept for the view and the file, and keeps each place its reader scrolls to.
// Every scroll is kept, since it is where the reader is, except the one where content that is short or still
// loading clamps the place to its end. Restoring is armed when the view mounts and each time its element is put
// back, which its animationstart says, since a detached element starts at 0 without a scroll or a resize. It
// ends once the place is reached or any other scroll happens, and stays armed while content that is too short
// clamps it. After that a resize restores nothing, so the browser's scroll anchoring keeps the text in place
// when content grows above the reader. A scroll within 1 px of where the window last put the place, or of the
// last place kept, is the browser snapping the position to a pixel as the text lays out, not the reader. A view that scrolls within itself, as a frame does, says the place with
// Scrolled.
export const Holding = Mount.make(
  "pico/files-ui/Holding",
  {
    args: { viewer: Schema.NullOr(Schema.String), path: Schema.String, aimed: Schema.String },
  },
  (node: HTMLElement, first, changes) =>
    Effect.gen(function* () {
      const place = yield* TabPlace;
      const services = yield* Effect.context<never>();
      const run = Effect.runSyncWith(services);
      let args = first;
      let wanted =
        first.viewer === null
          ? null
          : run(Effect.map(place.last, (last) => topOf(last, first.viewer ?? "", first.path)));
      // A line that is aimed at is where the reader is, so it is kept as any scroll is.
      const aiming = (aimed: string) => {
        if (aimed !== "") wanted = null;
      };
      aiming(first.aimed);

      let armed = true;
      let rest: number | null = null;
      const keep = (top: number) => {
        wanted = top;
        rest = top;
        armed = false;
        const { viewer, path } = args;
        if (viewer === null) return;
        run(
          Effect.flatMap(place.last, (last) => {
            const views = Option.getOrUndefined(decodeKept(last))?.views ?? {};
            return place.keep({ views: { ...views, [viewer]: { path, top } } });
          }),
        );
      };
      const reach = () => Math.max(0, node.scrollHeight - node.clientHeight);
      const restore = () => {
        if (!armed || wanted === null || node.clientHeight === 0) return;
        const goal = Math.min(wanted, reach());
        if (Math.abs(node.scrollTop - goal) > 1) {
          node.scrollTop = wanted;
        }
        rest = node.scrollTop;
        if (wanted <= reach()) armed = false;
      };
      const onScroll = () => {
        const top = node.scrollTop;
        if (node.clientHeight === 0) return;
        if (rest !== null && Math.abs(top - rest) <= 1) return;
        if (wanted !== null && top < wanted && top >= reach() - 1) return;
        keep(Math.round(top));
      };
      const onScrolled = (event: Event) => {
        const top = Scrolled.topOf(event);
        if (top !== undefined) keep(top);
      };
      const onAttached = (event: AnimationEvent) => {
        if (event.target !== node) return;
        armed = true;
        restore();
      };
      const watching = new ResizeObserver(restore);
      const watched = new Set<Element>();
      const watchChildren = () => {
        for (const child of node.children)
          if (!watched.has(child)) {
            watched.add(child);
            watching.observe(child);
          }
      };
      const children = new MutationObserver(watchChildren);

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener("scroll", onScroll, { passive: true });
          node.addEventListener(Scrolled.name, onScrolled);
          node.addEventListener("animationstart", onAttached);
          watching.observe(node);
          watchChildren();
          children.observe(node, { childList: true });
          restore();
        }),
        () =>
          Effect.sync(() => {
            node.removeEventListener("scroll", onScroll);
            node.removeEventListener(Scrolled.name, onScrolled);
            node.removeEventListener("animationstart", onAttached);
            watching.disconnect();
            children.disconnect();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.aimed !== args.aimed) aiming(next.aimed);
          args = next;
        }),
      );
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
