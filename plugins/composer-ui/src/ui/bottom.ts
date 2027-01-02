import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { itemTypes, type RowItem, type SendButton, type SendState } from "../api.ts";
import { PastedFiles } from "./attaching.ts";
import styles from "./composer.module.css";
import { ComposerMessage } from "./drafts.ts";
import { MessageEditor, MessageField } from "./field/editor.ts";
import { rowGroups } from "./row/groups.ts";
import { imageStrip } from "./slot/images.ts";
import type { ShownLine } from "./slot/line.ts";
import { WatchLink } from "./stopping.ts";

export const Field = Html.ref("Field", "div");

export const continuesId = (session: SessionId) => `continues-${session}`;

// The field at the bottom of a session with its row of items. While an edit is open it is folded: the
// field stays mounted, hidden and inert, so its caret and undo survive, and the kept draft leads back to it.
export const bottomForm = (
  h: Html.H<typeof ComposerMessage.Type>,
  {
    session,
    edit,
    draft,
    line,
    folded,
    items,
    button,
    sendProps,
    noModel,
    seen,
  }: {
    readonly session: SessionId;
    readonly edit: { readonly place: Seq | null } | undefined;
    readonly draft: Draft;
    readonly line: ShownLine;
    readonly folded: boolean;
    readonly items: ReadonlyArray<RowItem>;
    readonly button: SendState;
    readonly sendProps: typeof SendButton.props.Type;
    readonly noModel: string | undefined;
    readonly seen: number;
  },
) => {
  const [left, right] = rowGroups(h, {
    items: folded ? items.filter(({ type }) => type !== itemTypes.send) : items,
    session,
    button,
    sendProps,
    pressed: ComposerMessage.Pressed(),
    attached: (files) => ComposerMessage.Attached({ files }),
    reported: (problem) => ComposerMessage.ModelReported({ problem }),
  });
  const kept = draft.text.trim() !== "" || draft.images.length > 0;
  return h.form
    .class(styles.composer)
    .attr("data-testid", "composer-ui/form")
    .on("submit", ComposerMessage.Ignored(), { preventDefault: true })
    .onMount(PastedFiles().pipe(Mount.map((files) => ComposerMessage.Attached({ files }))))
    .children(
      h.div
        .class(styles.contents)
        .attrs({
          hidden: folded ? "" : undefined,
          inert: folded ? "" : undefined,
        })
        .children(
          imageStrip(h, { session, images: draft.images }),
          MessageField(h)
            // Html.ref names only the tags of HTMLElementTagNameMap, and a custom element's node is an HTMLElement.
            .ref(Field as never)
            .class(styles.field)
            .attrs({
              role: "textbox",
              "aria-multiline": "true",
              "aria-label": "Message",
              "aria-placeholder": "Message pico",
              "aria-describedby": noModel,
              "data-message-field": folded ? undefined : "",
              "data-testid": "composer-ui/field",
              "data-autofocus": folded ? undefined : "",
            })
            .on("typed", ({ session, text, n }) => ComposerMessage.Typed({ session, text, n }))
            .on("entered", ({ held }) =>
              held ? ComposerMessage.Ignored() : ComposerMessage.Submitted(),
            )
            .onMount(
              MessageEditor({ session, earlier: draft.earlier ?? [], text: draft.text, seen }),
            ),
        ),
      h.div
        .class(styles.row)
        .attr("data-testid", "composer-ui/row")
        .children(
          left,
          edit === undefined &&
            line.version !== null &&
            h.span
              .class(styles.from)
              .attr("id", continuesId(session))
              .attr("data-testid", "composer-ui/continues")
              .children(
                h.span.class(styles.long).children("Continues"),
                h.span.class(styles.short).children("From"),
                ` version ${line.version}`,
              ),
          right,
          folded &&
            kept &&
            h.button
              .class(styles.kept)
              .attrs({
                type: "button",
                "aria-label": "Back to your draft",
                "data-testid": "composer-ui/kept-draft",
                "data-turns": "-1",
                "data-turns-row": "slot",
                "data-keeps-place": "slot",
              })
              .on("click", ComposerMessage.Resumed())
              .children(
                "Draft",
                draft.text.trim() !== "" &&
                  h.span.class(styles.long).children(`: ${draft.text.trim()}`),
              ),
          button !== "Send" &&
            h.span
              .key(session)
              .class(styles.hidden)
              .onMount(
                WatchLink({ session }).pipe(
                  Mount.map((gone) => ComposerMessage.LinkChanged({ away: gone })),
                ),
              ),
        ),
      noModel !== undefined &&
        h.p
          .class(styles.note)
          .attr("id", noModel)
          .children("Select a model to send the first message."),
    );
};
