import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { type DraftImage, DraftImageId, Drafts, Entries } from "@usepico/ui/client";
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

// Shows the image from the device while its element is on the page.
const Drawn = Mount.makeStream(
  "pico/composer-ui/Drawn",
  { args: { session: SessionId, id: DraftImageId } },
  (element: { src: string }, { session, id }) =>
    Stream.callback<never, never, Drafts>(() =>
      Effect.gen(function* () {
        const image = yield* Drafts.use((drafts) => drafts.image(session, id));
        if (image === null) return;
        element.src = yield* Effect.acquireRelease(
          Effect.sync(() => URL.createObjectURL(image)),
          (url) => Effect.sync(() => URL.revokeObjectURL(url)),
        );
      }),
    ),
);

export const thumbnail = <M>(h: Html.H<M>, session: SessionId, { id, name }: DraftImage) =>
  h.img
    .class(styles.thumbnail)
    .attr("alt", name)
    .attr("title", name)
    .onMount(Drawn({ session, id }));
