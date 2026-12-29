import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "@usepico/unread/api";
import { Daemon, Entries } from "@usepico/ui/client";
import { arrivingAttribute } from "../places.ts";

const endIsShown = (column: HTMLElement, scroller: Element) =>
  column.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().bottom + 1;

// Whether the user can see the end of the column of rows: the window is in front, nothing hides the
// column, no place is on its way to a row, and the scroller around it shows its end. A page, tab or Space that hides the column changes
// an attribute of one of its ancestors, which no layout observer reports.
const sightOf = (column: HTMLElement) =>
  Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const scroller = column.parentElement;
        if (scroller === null) return () => {};
        const look = () =>
          Queue.offerUnsafe(
            queue,
            document.visibilityState === "visible" &&
              document.hasFocus() &&
              column.checkVisibility({ visibilityProperty: true }) &&
              !scroller.hasAttribute(arrivingAttribute) &&
              endIsShown(column, scroller),
          );
        const ancestors = new MutationObserver(look);
        const watchAncestors = () => {
          ancestors.disconnect();
          for (let each: Element | null = column; each !== null; each = each.parentElement)
            ancestors.observe(each, {
              attributes: true,
              attributeFilter: ["class", "style", "hidden", "inert", arrivingAttribute],
            });
        };
        const sizes = new ResizeObserver(() => {
          watchAncestors();
          look();
        });
        watchAncestors();
        sizes.observe(column);
        sizes.observe(scroller);
        window.addEventListener("focus", look);
        window.addEventListener("blur", look);
        document.addEventListener("visibilitychange", look);
        scroller.addEventListener("scroll", look, { passive: true });
        look();
        return () => {
          ancestors.disconnect();
          sizes.disconnect();
          window.removeEventListener("focus", look);
          window.removeEventListener("blur", look);
          document.removeEventListener("visibilitychange", look);
          scroller.removeEventListener("scroll", look);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  ).pipe(Stream.changes);

export const WatchSight = Mount.makeStream(
  "pico/conversation-ui/WatchSight",
  {},
  (column: HTMLElement) => sightOf(column),
);

// rows is null while pico/unread is off. n counts the lists, so that a list that comes again at the next
// connection is a new value.
export class Listed extends Query.StreamService<Listed>()("pico/conversation-ui/Listed", {
  success: Schema.Struct({
    n: Schema.Int,
    rows: Schema.NullOr(UnreadApi.actions.list.output),
  }),
}) {}

export class Newest extends Query.StreamService<Newest>()("pico/conversation-ui/Newest", {
  args: { session: SessionId },
  success: Schema.NullOr(Seq),
}) {}

// Whether pico answered.
export class Read extends Command.Service<Read>()("pico/conversation-ui/Read", {
  args: { session: SessionId, through: Seq },
  success: Schema.Boolean,
}) {}

export const seen = Layer.mergeAll(
  Listed.toLayer(
    Daemon.useSync((daemon) => () => {
      // A subscription ends at its first failure, so after one each list of sessions, which comes anew at
      // each connection, asks again.
      const ask = daemon
        .subscribe(UnreadApi.actions.list, {})
        .pipe(Stream.catch(() => Stream.concat(Stream.succeed(null), Stream.never)));
      const asked = daemon
        .subscribe(UnreadApi.actions.list, {})
        .pipe(
          Stream.catch(() =>
            daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(Stream.switchMap(() => ask)),
          ),
        );
      return asked.pipe(
        Stream.zipWithIndex,
        Stream.map(([rows, n]) => ({ n, rows })),
        Stream.catch(() => Stream.empty),
      );
    }),
  ),
  Newest.toLayer(
    Entries.useSync(
      (entries) =>
        ({ session }) =>
          entries.of(session).pipe(
            Stream.map((held) => held.at(-1)?.seq ?? null),
            Stream.changes,
            Stream.catch(() => Stream.never),
          ),
    ),
  ),
  Read.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ session, through }) =>
          daemon.call(UnreadApi.actions.read, { session, through }).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          ),
    ),
  ),
);
