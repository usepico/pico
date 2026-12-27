import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const slack = 40;

// A log goes on to its newest line only while it is at the end, so one that the user scrolled up stays where
// it is. Marked is the line the user points at on the timeline, which scrolls into the log's own box and
// leaves the page where it is.
export const LogScroll = Mount.make(
  "pico/automation-ui/LogScroll",
  { args: { marked: Schema.NullOr(Schema.Int) } },
  (log: HTMLElement, first, changes) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        let atEnd = true;
        const onScroll = () => {
          atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < slack;
        };
        const onRows = () => {
          if (atEnd) log.scrollTop = log.scrollHeight;
        };
        log.scrollTop = log.scrollHeight;
        log.addEventListener("scroll", onScroll);
        const observer = new MutationObserver(onRows);
        observer.observe(log, { childList: true });
        return { onScroll, observer };
      }),
      () =>
        Stream.runForEach(changes, ({ marked }) =>
          Effect.sync(() => {
            const row =
              marked === null ? null : log.querySelector<HTMLElement>(`[data-seq="${marked}"]`);
            if (row === null) return;
            if (
              row.offsetTop < log.scrollTop ||
              row.offsetTop + row.offsetHeight > log.scrollTop + log.clientHeight
            )
              log.scrollTop = row.offsetTop - log.clientHeight / 2;
          }),
        ).pipe(Effect.as(Component.noop)),
      ({ onScroll, observer }) =>
        Effect.sync(() => {
          observer.disconnect();
          log.removeEventListener("scroll", onScroll);
        }),
    ),
);
