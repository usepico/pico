import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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
      Schema.Struct({
        path: Schema.String,
        top: Schema.Finite,
        block: Schema.optionalKey(Block),
        // The view was scrolled to its end, which it keeps following, and the start of the part of the file
        // it shows when that is not the file's start.
        end: Schema.optionalKey(Schema.Boolean),
        tail: Schema.optionalKey(Schema.Int),
      }),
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

export const endOf = (value: Schema.Json | null, viewer: string, path: string) => {
  const place = placeOf(value, viewer, path);
  return { end: place?.end === true, tail: place?.tail ?? null };
};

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
//
// A view with follow also keeps its reader at its end: once the reader scrolls to the bottom of a view that
// scrolls, the bottom is put back each time the view grows, until the reader scrolls up, and the mount says
// with true and false when that changes. goto sends the reader to the top or the bottom, as a button does.
// tail is kept with the place.
export const Holding = Mount.makeStream(
  "pico/files-ui/Holding",
  {
    args: {
      viewer: Schema.NullOr(Schema.String),
      path: Schema.String,
      aimed: Schema.String,
      follow: Schema.Boolean,
      goto: Schema.Struct({ id: Schema.Int, to: Schema.Literals(["top", "bottom"]) }),
      tail: Schema.NullOr(Schema.Int),
    },
  },
  (node: HTMLElement, first, changes) =>
    Stream.callback<boolean>((queue) =>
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
        let atEnd = first.follow && kept?.end === true;
        // A line that is aimed at is where the reader is, so it is kept as any scroll is.
        const aiming = (aimed: string) => {
          if (aimed !== "") {
            wanted = null;
            block = null;
          }
        };
        aiming(first.aimed);
        if (first.aimed !== "") atEnd = false;

        let armed = true;
        let rest: number | null = null;
        const write = (top: number, at: Block | null) => {
          const { viewer, path, follow, tail } = args;
          if (viewer === null) return;
          run(
            keepView(place, viewer, {
              path,
              top,
              ...(at === null ? {} : { block: at }),
              ...(follow ? { end: atEnd } : {}),
              ...(tail === null ? {} : { tail }),
            }),
          );
        };
        const keep = (top: number, at: Block | null = null) => {
          wanted = top;
          block = at;
          rest = top;
          armed = false;
          write(top, at);
        };
        const reach = () => Math.max(0, node.scrollHeight - node.clientHeight);
        const setEnd = (at: boolean) => {
          if (!args.follow || at === atEnd) return;
          atEnd = at;
          Queue.offerUnsafe(queue, at);
          write(Math.round(node.scrollTop), blockIn(node));
        };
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
          if (node.clientHeight === 0) return;
          if (atEnd) {
            height = node.scrollHeight;
            if (Math.abs(node.scrollTop - reach()) > 1) node.scrollTop = reach();
            rest = node.scrollTop;
            return;
          }
          const goal = goalOf();
          if (!armed || goal === null) return;
          if (Math.abs(node.scrollTop - Math.min(goal, reach())) > 1) {
            node.scrollTop = goal;
          }
          rest = node.scrollTop;
          if (goal <= reach()) armed = false;
        };
        // A scroll that comes with a change of the content's height is the browser keeping its place, not the
        // reader: the place is put back.
        let height = 0;
        const onScroll = () => {
          const top = node.scrollTop;
          if (node.clientHeight === 0) return;
          if (atEnd && node.scrollHeight !== height) {
            height = node.scrollHeight;
            restore();
            return;
          }
          if (rest !== null && Math.abs(top - rest) <= 1) return;
          if (wanted !== null && top < wanted && top >= reach() - 1) return;
          setEnd(top >= reach() - 2 && reach() > 0);
          keep(Math.round(top), blockIn(node));
        };
        const onWheel = (event: WheelEvent) => {
          if (event.deltaY < 0) setEnd(false);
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
            node.addEventListener("wheel", onWheel, { passive: true });
            node.addEventListener(Scrolled.name, onScrolled);
            node.addEventListener("animationstart", onAttached);
            watching.observe(node);
            watchChildren();
            children.observe(node, { childList: true });
            restore();
            Queue.offerUnsafe(queue, atEnd);
          }),
          () =>
            Effect.sync(() => {
              node.removeEventListener("scroll", onScroll);
              node.removeEventListener("wheel", onWheel);
              node.removeEventListener(Scrolled.name, onScrolled);
              node.removeEventListener("animationstart", onAttached);
              watching.disconnect();
              children.disconnect();
            }),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              const previous = args;
              args = next;
              if (next.aimed !== previous.aimed) {
                aiming(next.aimed);
                if (next.aimed !== "") setEnd(false);
              }
              if (next.goto.id !== previous.goto.id) {
                block = null;
                if (next.goto.to === "bottom") {
                  wanted = null;
                  setEnd(true);
                } else {
                  setEnd(false);
                  wanted = 0;
                  armed = true;
                }
                restore();
              } else if (next.tail !== previous.tail)
                write(Math.round(node.scrollTop), blockIn(node));
            }),
          ),
        );
      }),
    ).pipe(Stream.changes),
);
