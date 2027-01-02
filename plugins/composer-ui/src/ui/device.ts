import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { ImageRef, ImagesApi } from "@usepico/images/api";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DraftImage, DraftImageId, Drafts, Entries } from "@usepico/ui/client";
import styles from "./composer.module.css";

export const Recorded = Mount.makeStream(
  "pico/composer-ui/Recorded",
  { args: { session: SessionId, id: InputId } },
  (_notice, { session, id }) =>
    Stream.unwrap(Entries.useSync((entries) => entries.of(session))).pipe(
      Stream.filter((entries) => entries.some(({ kind, key }) => kind === "input" && key === id)),
      Stream.take(1),
      Stream.catch(() => Stream.empty),
    ),
);

const objectUrl = (blob: Blob) =>
  Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(blob)),
    (url) => Effect.sync(() => URL.revokeObjectURL(url)),
  );

// Shows the image from the device while its element is on the page. An image the session already holds has no
// bytes on the device: it is read from pico, and the element stays empty until pico answers, asking again each
// second while pico is away.
const Drawn = Mount.makeStream(
  "pico/composer-ui/Drawn",
  { args: { session: SessionId, id: DraftImageId, sent: Schema.NullOr(ImageRef) } },
  (element: { src: string }, { session, id, sent }) =>
    Stream.callback<never, never, Drafts | Daemon>(() =>
      Effect.gen(function* () {
        const image = yield* Drafts.use((drafts) => drafts.image(session, id));
        if (image !== null) {
          element.src = yield* objectUrl(image);
          return;
        }
        if (sent === null) return;
        const daemon = yield* Daemon;
        const { mime, data } = yield* daemon
          .call(ImagesApi.actions.read, { session, hash: sent.hash })
          .pipe(
            Effect.retry({
              while: ({ _tag }) => _tag === "Offline",
              schedule: Schedule.spaced("1 second"),
            }),
          );
        element.src = yield* objectUrl(new Blob([new Uint8Array(data)], { type: mime }));
      }).pipe(Effect.ignore),
    ),
);

export const thumbnail = <M>(h: Html.H<M>, session: SessionId, { id, name, sent }: DraftImage) =>
  h.img
    .class(styles.thumbnail)
    .attr("alt", name)
    .attr("title", name)
    .attr("data-testid", "composer-ui/attached-image")
    .onMount(Drawn({ session, id, sent: sent ?? null }));
