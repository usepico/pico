import * as Mount from "effect/ui/Mount";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import type { InputId } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Draft, type DraftMessage, icon } from "@usepico/ui/client";
import { CopiedChips, withChips } from "../chip/chip.ts";
import styles from "../composer.module.css";
import { hasContent, turnsElsewhere } from "../draft.ts";
import { Recorded, thumbnail } from "../device.ts";

// The words Discard, or only its icon where the panel is narrow.
export const discardLabel = <M>(h: Html.H<M>) => [
  icon(h, "x", styles.discardIcon),
  h.span.class(styles.discardText).children("Discard"),
];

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
    const waiting = turnsElsewhere(draft, message);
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
          .attrs({ type: "button", disabled: waiting ? "" : undefined })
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
    waiting,
  }: {
    readonly session: SessionId;
    readonly message: DraftMessage;
    // Whether another message that takes the conversation back is on its way, which Retry waits for.
    readonly waiting: boolean;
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
      h.div.class(styles.slotRow).children(
        h.div.class(styles.slotActions).children(
          h.button
            .class(styles.quiet)
            .attrs({
              type: "button",
              "aria-label": "Discard",
              "data-testid": "composer-ui/unsent-discard",
            })
            .on("click", discarded(id))
            .children(discardLabel(h)),
          h.button
            .class(styles.pill)
            .attrs({
              type: "button",
              "data-testid": "composer-ui/unsent-retry",
              disabled: waiting ? "" : undefined,
            })
            .on("click", retried(id))
            .children("Retry"),
        ),
        pager,
      ),
  ];
};
