import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { TabPlace } from "@usepico/ui/client";
import { Scrolled } from "./scrolled.ts";

// What a FilePage keeps for its tab: for each view that shows the file, how far its reader scrolled it and the
// block in view there, or the place in the view's own form. A file that another view or another path shows in the same tab, as a page embedded
// in another plugin's tab may, reads nothing of it.
const Block = Schema.Struct({
  path: Schema.mutable(Schema.Array(Schema.Int)),
  offset: Schema.Finite,
});
type Block = typeof Block.Type;
const Kept = Schema.Struct({
  views: Schema.Record(
    Schema.String,
    Schema.Union([
      Schema.Struct({ path: Schema.String, top: Schema.Finite, block: Schema.optionalKey(Block) }),
      Schema.Struct({ path: Schema.String, own: Schema.Json }),
    ]),
  ),
});
type View = (typeof Kept.Type)["views"][string];
const viewsOf = (value: Schema.Json | null) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Kept)(value))?.views ?? {};

const viewOf = (value: Schema.Json | null, viewer: string, path: string) => {
  const view = viewsOf(value)[viewer];
  return view?.path === path ? view : null;
};

const placeOf = (value: Schema.Json | null, viewer: string, path: string) => {
  const view = viewOf(value, viewer, path);
  return view !== null && "top" in view ? view : null;
};

// Keeps the places of the other views.
const keepView = (place: typeof TabPlace.Service, viewer: string, view: View) =>
  Effect.flatMap(place.last, (last) => place.keep({ views: { ...viewsOf(last), [viewer]: view } }));

// The place of a view that scrolls inside itself and keeps its place in a form of its own, such as a page and a
// part of it. viewer and path are those the view was given. Without a viewer the view is not in a FilePage, and
// nothing is read or kept.
export const OwnPlace = {
  of: (viewer: string | undefined, path: string) =>
    Effect.map(TabPlace, (place) => ({
      last:
        viewer === undefined
          ? Effect.succeed(null)
          : Effect.map(place.last, (last) => {
              const view = viewOf(last, viewer, path);
              return view !== null && "own" in view ? view.own : null;
            }),
      keep: (own: Schema.Json) =>
        viewer === undefined ? Effect.void : keepView(place, viewer, { path, own }),
    })),
};

export const topOf = (value: Schema.Json | null, viewer: string, path: string) =>
  placeOf(value, viewer, path)?.top ?? null;

// The first block of the node that reaches below the node's top edge, as child indices from the node, and how
// far its top is above that edge. A binary search over each level's children, since they are in order.
const blockIn = (node: HTMLElement): Block | null => {
  const edge = node.getBoundingClientRect().top;
  const path: number[] = [];
  let at: Element = node;
  while (path.length < 8) {
    const kids = at.children;
    let low = 0;
    let high = kids.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((kids[mid]?.getBoundingClientRect().bottom ?? 0) > edge) high = mid;
      else low = mid + 1;
    }
    const next = kids[low];
    if (next === undefined) break;
    path.push(low);
    at = next;
    if (at.getBoundingClientRect().top >= edge) break;
  }
  return path.length === 0
    ? null
    : { path, offset: Math.round(edge - at.getBoundingClientRect().top) };
};

const blockOf = (node: HTMLElement, block: Block): Element | null => {
  let at: Element = node;
  for (const index of block.path) {
    const next = at.children[index];
    if (next === undefined) return null;
    at = next;
  }
  return at;
};

// Puts back the place this tab kept, the block in view and its offset (the pixels from the top when the block
// is gone), and keeps each place its reader scrolls to. Restoring is armed when the view mounts and whenever
// its element is attached again (animationstart), and ends once the place is reached or the reader scrolls.
// `rest` is where the window last put the place or the reader left it: a scroll within 1 px of it is the
// browser snapping to a pixel. A view that scrolls inside itself, as a frame does, reports with Scrolled.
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
      const kept =
        first.viewer === null
          ? null
          : run(Effect.map(place.last, (last) => placeOf(last, first.viewer ?? "", first.path)));
      let wanted: number | null = kept?.top ?? null;
      let block: Block | null = kept?.block ?? null;
      // A line that is aimed at is where the reader is, so it is kept as any scroll is.
      const aiming = (aimed: string) => {
        if (aimed !== "") {
          wanted = null;
          block = null;
        }
      };
      aiming(first.aimed);

      // Where the browser keeps what the reader sees in place while content above it changes height, the place
      // stays reached once it is. Where it does not, as in iOS, a picture that loads above the place moves it, so
      // the place is put back until the reader scrolls or touches the page.
      const anchoring = CSS.supports("overflow-anchor", "auto");
      let armed = true;
      let rest: number | null = null;
      const keep = (top: number, at: Block | null = null) => {
        wanted = top;
        block = at;
        rest = top;
        armed = false;
        const { viewer, path } = args;
        if (viewer === null) return;
        run(keepView(place, viewer, { path, top, ...(at === null ? {} : { block: at }) }));
      };
      const reach = () => Math.max(0, node.scrollHeight - node.clientHeight);
      const goalOf = () => {
        const found = block === null ? null : blockOf(node, block);
        if (block !== null && found !== null)
          return (
            node.scrollTop +
            found.getBoundingClientRect().top -
            node.getBoundingClientRect().top +
            block.offset
          );
        return block !== null && node.children.length === 0 ? null : wanted;
      };
      const restore = () => {
        const goal = goalOf();
        if (!armed || goal === null || node.clientHeight === 0) return;
        if (Math.abs(node.scrollTop - Math.min(goal, reach())) > 1) {
          node.scrollTop = goal;
          // A follow of an earlier scroll would keep the browser's 1 px snap of this place as the reader's.
          moving = false;
          latest += 1;
        }
        rest = node.scrollTop;
        if (goal <= reach() && anchoring) armed = false;
      };
      // iOS ends a momentum scroll in steps of 1 px, which the guard in onScroll takes for snapping, so the
      // place of the reader's last pixels is read once the scroll has stopped.
      const fork = Effect.runForkWith(services);
      let moving = false;
      let latest = 0;
      const stopped = () => {
        moving = false;
        const top = node.scrollTop;
        if (node.clientHeight > 0 && rest !== null && top !== rest && Math.abs(top - rest) <= 1)
          keep(Math.round(top), blockIn(node));
      };
      const follow = () => {
        moving = true;
        latest += 1;
        const mine = latest;
        fork(
          Effect.sleep("150 millis").pipe(
            Effect.andThen(Effect.sync(() => (mine === latest ? stopped() : undefined))),
          ),
        );
      };
      const onScroll = () => {
        const top = node.scrollTop;
        if (node.clientHeight === 0) return;
        if (rest !== null && Math.abs(top - rest) <= 1) {
          if (moving) follow();
          return;
        }
        if (wanted !== null && top < wanted && top >= reach() - 1) return;
        keep(Math.round(top), blockIn(node));
        follow();
      };
      // A finger on the page ends the restoring, since writing scrollTop stops a momentum scroll and fights a drag.
      // Where the page stands is then the place to guard, and the stored place stays until the reader scrolls.
      const onTouch = () => {
        armed = false;
        wanted = Math.round(node.scrollTop);
        rest = node.scrollTop;
        block = blockIn(node);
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
          node.addEventListener("touchstart", onTouch, { passive: true });
          node.addEventListener(Scrolled.name, onScrolled);
          node.addEventListener("animationstart", onAttached);
          watching.observe(node);
          watchChildren();
          children.observe(node, { childList: true });
          restore();
        }),
        () =>
          Effect.sync(() => {
            latest = -1;
            node.removeEventListener("scroll", onScroll);
            node.removeEventListener("touchstart", onTouch);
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
