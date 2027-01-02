import * as Mount from "effect/ui/Mount";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import type { InputId } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import type { Draft, DraftMessage } from "@usepico/ui/client";
import { CopiedChips, withChips } from "../chip/chip.ts";
import styles from "../composer.module.css";
import { hasContent } from "../draft.ts";
import { Recorded, thumbnail } from "../device.ts";

const reasonOf = ({ state }: DraftMessage) =>
  state._tag === "Failed" ? state.reason : "the window closed before pico answered";

// A message sent from the bottom field that the session does not hold, above the field with the reason, Retry
// and Discard. A version that was not sent from the bottom is shown in its place in the conversation by
// unsentBubble.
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
  draft.messages.flatMap((message) => {
    const { id, text, images, state } = message;
    if (state._tag === "Sending" || !hasContent(message) || message.continues?.at !== undefined)
      return [];
    return h.div
      .key(id)
      .class(styles.unsent)
      .attr("aria-label", "Unsent message")
      .onMount(Recorded({ session, id }).pipe(Mount.map(() => cleared(id))))
      .children(
        h.p
          .class(styles.alert)
          .attr("role", "alert")
          .children(`Sending failed: ${reasonOf(message)}`),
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
      );
  });

// The version that was sent from an edit, in its place: a filled bubble with the message's own text and
// images. While it is Sending that is all. Once it failed, the reason, Retry and Discard follow in one row
// with the pager.
export const unsentBubble = <M, R>(
  h: Html.H<M>,
  {
    session,
    message,
    retried,
    discarded,
    pager,
  }: {
    readonly session: SessionId;
    readonly message: DraftMessage;
    readonly retried: (id: InputId) => M;
    readonly discarded: (id: InputId) => M;
    readonly pager: View.Input<M, R> | false;
  },
) => {
  const { id, text, images, state } = message;
  return [
    h.div
      .class(styles.sentBubble)
      .attr("data-testid", "composer-ui/unsent-bubble")
      .children(
        images.length > 0 &&
          h.div
            .class(styles.sentImages)
            .children(...images.map((image) => thumbnail(h, session, image).key(image.id))),
        text !== "" &&
          h.p
            .class(styles.sentText)
            .onMount(CopiedChips())
            .children(...withChips(h, text, id)),
      ),
    state._tag !== "Sending" &&
      h.p
        .class(styles.alert, styles.slotRefusals)
        .attr("role", "alert")
        .children(`Sending failed: ${reasonOf(message)}`),
    state._tag !== "Sending" &&
      h.div
        .class(styles.slotRow)
        .children(
          h.button
            .class(styles.quiet)
            .attrs({ type: "button", "data-testid": "composer-ui/unsent-discard" })
            .on("click", discarded(id))
            .children("Discard"),
          h.button
            .class(styles.pill)
            .attrs({ type: "button", "data-testid": "composer-ui/unsent-retry" })
            .on("click", retried(id))
            .children("Retry"),
          pager,
        ),
  ];
};
