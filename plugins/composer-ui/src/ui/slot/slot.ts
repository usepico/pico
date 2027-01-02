import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import * as FileDrop from "effect/ui/kit/FileDrop";
import { PagerItem } from "@usepico/rewind-ui/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { type Draft, editAt, icon } from "@usepico/ui/client";
import { PastedFiles } from "../attaching.ts";
import styles from "../composer.module.css";
import { turnsElsewhere } from "../draft.ts";
import { ComposerMessage } from "../drafts.ts";
import { MessageEditor, MessageField } from "../field/editor.ts";
import { imageStrip } from "./images.ts";
import { discardLabel, unsentBubble } from "./unsent.ts";

// The composer of a slot in the conversation, drawn in the user row of the message it started from: the
// outlined bubble of the edit that is open, or the filled bubble of a message the session does not hold yet,
// with the reason it failed, Retry and Discard under it. The pager of the place ends the one row under the
// bubble. The field at the bottom is not part of it.
export const slotView = (
  h: Html.H<typeof ComposerMessage.Type>,
  {
    session,
    edit,
    draft,
    refusals,
    turning,
    seen,
    announced,
  }: {
    readonly session: SessionId;
    readonly edit: { readonly place: Seq | null };
    readonly draft: Draft;
    readonly refusals: ReadonlyArray<string>;
    readonly turning: boolean;
    readonly seen: number;
    // Whether a turn of the window just drew this slot.
    readonly announced: boolean;
  },
) => {
  const held = editAt(draft, edit.place);
  const lost = draft.messages.find(({ continues }) => continues?.at?.place === edit.place);
  const from = held?.from ?? lost?.continues?.at?.from;
  const pagerProps = { session, text: "", at: 0, last: false };
  const pager =
    from === undefined
      ? false
      : PagerItem.render(h, {
          key: "pager",
          props: { ...pagerProps, seq: from },
          fallback: () => h.span,
        });
  const blocked = turning || held === undefined;
  return FileDrop.FileDrop(h, {
    key: "drop",
    props: { multiple: true },
    onEmit: ({ files }) => ComposerMessage.Attached({ files }),
    view: (drop) =>
      drop.root(h.div.class(styles.slot).attr("data-testid", "composer-ui/slot")).children(
        ...(held === undefined
          ? lost === undefined
            ? []
            : unsentBubble(h, {
                session,
                message: lost,
                retried: (id) => ComposerMessage.Retried({ id }),
                discarded: (id) => ComposerMessage.Discarded({ id }),
                pager,
                waiting: turnsElsewhere(draft, lost),
              })
          : [
              h.form
                .class(styles.slotForm)
                .attr("data-testid", "composer-ui/edit-form")
                .on("submit", ComposerMessage.Ignored(), { preventDefault: true })
                .onMount(
                  PastedFiles().pipe(Mount.map((files) => ComposerMessage.Attached({ files }))),
                )
                .children(
                  imageStrip(h, { session, images: held.images }),
                  MessageField(h)
                    .class(styles.slotField)
                    .attrs({
                      role: "textbox",
                      "aria-multiline": "true",
                      "aria-label": "Edit message",
                      "data-message-field": "",
                      "data-testid": "composer-ui/edit-field",
                      "data-autofocus": "",
                    })
                    .on("typed", ({ session, text, n }) =>
                      ComposerMessage.Typed({ session, text, n }),
                    )
                    .on("entered", ({ held: repeated }) =>
                      repeated || blocked ? ComposerMessage.Ignored() : ComposerMessage.Submitted(),
                    )
                    .on("escaped", () => ComposerMessage.Escaped())
                    .onMount(
                      MessageEditor({
                        session,
                        earlier: [],
                        text: held.text,
                        seen,
                        focus: announced,
                      }),
                    ),
                ),
              refusals.length > 0 &&
                h.div
                  .class(styles.slotRefusals)
                  .attr("role", "alert")
                  .children(
                    ...refusals.map((refusal) => h.p.class(styles.alert).children(refusal)),
                  ),
              h.div.class(styles.slotRow).children(
                h.div.class(styles.slotActions).children(
                  h.button
                    .class(styles.quiet)
                    .attrs({
                      type: "button",
                      "aria-label": "Discard",
                      "data-testid": "composer-ui/edit-discard",
                    })
                    .on("click", ComposerMessage.Dropped())
                    .children(discardLabel(h)),
                  h.button
                    .class(styles.pill)
                    .attrs({
                      type: "button",
                      "data-testid": "composer-ui/edit-send",
                      disabled:
                        blocked || (held.text.trim() === "" && held.images.length === 0)
                          ? ""
                          : undefined,
                    })
                    .on("click", ComposerMessage.Submitted())
                    .children(icon(h, "arrow-up", styles.icon), "Send"),
                ),
                pager,
              ),
            ]),
      ),
  });
};
