import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ContentHash, OwnPlace } from "@usepico/files-ui/api";
import { Copies, Daemon } from "@usepico/ui/client";
import { Away, dataFile } from "./data-file.ts";
import { linesOf, Standing } from "./standing.ts";
import styles from "./view.module.css";
import { loaded, Workers } from "./workers.ts";

const Kept = Schema.Struct({ page: Schema.Natural, part: Schema.Finite });

const Message = UiSchema.TaggedEnum({ Stands: { standing: Standing } });

const ShowPdf = Mount.makeStream(
  "ShowPdf",
  {
    args: {
      path: Schema.String,
      viewer: Schema.UndefinedOr(Schema.String),
      data: Schema.Uint8Array,
      hash: ContentHash,
    },
  },
  (node: HTMLElement, first, changes) =>
    Stream.callback<typeof Message.Type, never, Copies | Daemon | Workers>((queue) =>
      Effect.gen(function* () {
        const [{ Viewer }, { openPdf, plainText, version }] = yield* Effect.promise(loaded);
        const run = yield* FiberSet.makeRuntimePromise<Copies | Daemon>();
        const workers = yield* Workers;
        const place = yield* OwnPlace.of(first.viewer, first.path);
        const keep = Effect.runSyncWith(yield* Effect.context<never>());
        const start = Option.getOrNull(Schema.decodeUnknownOption(Kept)(yield* place.last));
        const viewer = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new Viewer(node, {
                files: {
                  read: (name) =>
                    run(
                      Effect.mapError(dataFile(version, name), (failed) =>
                        failed._tag === "Offline" ? new Away() : failed,
                      ),
                    ),
                  arrives: (name) =>
                    run(
                      Effect.retry(dataFile(version, name), {
                        while: ({ _tag }) => _tag === "Offline",
                        schedule: Schedule.spaced("1 second"),
                      }),
                    ),
                },
                plain: plainText,
                start,
                keep: ({ page, part }) => keep(place.keep({ page, part })),
                open: (data, options) => openPdf(data, workers.take(), options),
                tell: (standing) => Queue.offerUnsafe(queue, Message.Stands({ standing })),
              }),
          ),
          (viewer) => Effect.sync(() => viewer.close()),
        );
        viewer.show(first.data);
        let { hash } = first;
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.hash === hash) return;
            hash = next.hash;
            viewer.show(next.data);
          }),
        );
      }),
    ),
);

export const PdfPages = Html.component({
  name: "PdfPages",
  props: Schema.Struct({
    path: Schema.String,
    viewer: Schema.optionalKey(Schema.String),
    data: Schema.Uint8Array,
    hash: ContentHash,
  }),
  model: Schema.Struct({ standing: Standing }),
  message: Message,
}).make({
  init: () => ({ standing: { kind: "opening" } }),
  update: { Stands: ($, { standing }) => $.evolve({ standing: () => standing }) },
  view: (h, { standing }) => {
    const { path, viewer, data, hash } = h.props;
    const refused = standing.kind === "refused";
    const lines = linesOf(standing).map((line) =>
      h.p
        .key(line)
        .class(styles.notice)
        .attr("role", refused && standing.why === "broken" ? "alert" : "status")
        .children(line),
    );
    return h.div
      .class(styles.view)
      .attr("aria-busy", standing.kind === "opening" ? "true" : "false")
      .children(
        refused && lines,
        h.div
          .key("pages")
          .class(styles.scroller)
          .attrs({
            tabindex: refused ? "-1" : "0",
            role: "region",
            "aria-label": path.slice(path.lastIndexOf("/") + 1),
            "data-testid": "pdf-ui/pages",
          })
          .onMount(ShowPdf({ path, viewer, data, hash })),
        !refused && lines,
      );
  },
});
