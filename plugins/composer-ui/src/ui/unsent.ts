import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import type { InputId } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { CopiedChips, withChips } from "./chip/chip.ts";
import styles from "./composer.module.css";
import { hasContent } from "./draft.ts";
import { Recorded, thumbnail } from "./device.ts";

const unsentIn = ({ messages }: Draft) =>
  messages.flatMap(({ state, ...message }) =>
    state._tag === "Sending" || !hasContent(message)
      ? []
      : {
          ...message,
          reason: state._tag === "Failed" ? state.reason : "the window closed before pico answered",
        },
  );

export const unsentMessages = <M>(
  h: Html.H<M>,
  {
    session,
    draft,
    retried,
    cleared,
    discarded,
  }: {
    readonly session: SessionId;
    readonly draft: Draft;
    readonly retried: (id: InputId) => M;
    readonly cleared: (id: InputId) => M;
    readonly discarded: (id: InputId) => M;
  },
) =>
  unsentIn(draft).map(({ id, text, images, reason }) =>
    h.div
      .key(id)
      .class(styles.unsent)
      .attr("aria-label", "Unsent message")
      .onMount(Recorded({ session, id }).pipe(Mount.map(() => cleared(id))))
      .children(
        h.p.class(styles.alert).attr("role", "alert").children(`Sending failed: ${reason}`),
        images.length > 0 &&
          h.div
            .class(styles.images)
            .children(...images.map((image) => thumbnail(h, session, image).key(image.id))),
        text !== "" &&
          h.p
            .class(styles.unsentText)
            .onMount(CopiedChips())
            .children(...withChips(h, text, id)),
        h.button
          .class(styles.secondary)
          .attr("type", "button")
          .on("click", retried(id))
          .children("Retry"),
        h.button
          .class(styles.secondary)
          .attr("type", "button")
          .on("click", discarded(id))
          .children("Discard"),
      ),
  );
