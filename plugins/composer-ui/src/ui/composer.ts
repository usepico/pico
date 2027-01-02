import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as FileDrop from "effect/ui/kit/FileDrop";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Composer, ComposerEvent, PanelView } from "../api.ts";
import { PastedFiles } from "./attaching.ts";
import styles from "./composer.module.css";
import { Asking, AnswerShown, answered, nextAsk, notAsking, waitingIn } from "./asking.ts";
import { asksForWorkspace, needsModel } from "./draft.ts";
import { MessageEditor, MessageField } from "./field/editor.ts";
import { icon } from "@usepico/ui/client";
import { thumbnail } from "./device.ts";
import {
  Change,
  ChangeDraft,
  ComposerMessage,
  RunStop,
  SessionDraft,
  SessionRefusals,
} from "./drafts.ts";
import { unsentMessages } from "./unsent.ts";
import { Absent, PanelList } from "./panels.ts";
import { LastRow, RowList } from "./row/list.ts";
import { rowGroups } from "./row/groups.ts";
import { pressOf } from "./row/press.ts";
import { buttonOf } from "./run.ts";
import { StopRun, WatchLink, WatchRun } from "./stopping.ts";

const Field = Html.ref("Field", "div");

export const ComposerView = Html.component({
  name: "Composer",
  props: Composer.props,
  // taking: the types of the panels that took the message field's place. asking: the asks this composer made
  // of the page for a workspace, and the one it waits for an answer to.
  model: Schema.Struct({
    asking: Asking,
    modelProblem: Schema.NullOr(Schema.String),
    taking: Schema.Array(Schema.String),
    // The open run as the session's entries last said, and whether pico is away while the button is not Send.
    open: Schema.NullOr(
      Schema.Struct({ watched: SessionId, session: SessionId, run: Seq, paused: Schema.Boolean }),
    ),
    away: Schema.Boolean,
    // The number of the last change of the message field whose text the draft holds.
    seen: Schema.Finite,
  }),
  queries: {
    panels: { query: PanelList, args: () => ({}) },
    row: { query: RowList, args: () => ({}) },
  },
  message: ComposerMessage,
  events: ComposerEvent,
  reads: {
    draft: { provider: SessionDraft, select: (_model, { session }) => session },
    refusals: { provider: SessionRefusals, select: (_model, { session }) => session },
    lastRow: { provider: LastRow },
    stop: {
      provider: RunStop,
      select: ({ open }, { session }) => (open?.watched === session ? open.run : null),
    },
  },
}).make({
  init: () => ({
    asking: notAsking,
    modelProblem: null,
    taking: [],
    open: null,
    away: false,
    seen: 0,
  }),
  update: ($, input) => {
    const pressed = input._tag === "Pressed" ? pressOf($) : null;
    if (input._tag === "Pressed" && pressed === null) return $.model;
    if (pressed === "Stop") {
      const { open } = $.model;
      return open === null
        ? $.model
        : $.run(
            StopRun.make({ session: open.session, run: open.run }).pipe(
              Command.map(() => Component.noop),
            ),
          );
    }
    const message = input._tag === "Pressed" ? ComposerMessage.Submitted() : input;
    if (message._tag === "ModelReported") return $.evolve({ modelProblem: message.problem });
    if (message._tag === "PanelTook")
      return $.evolve({
        taking: [...$.model.taking.filter((type) => type !== message.type), message.type],
      });
    if (message._tag === "PanelFailed" || message._tag === "PanelGave") {
      return $.evolve({ taking: $.model.taking.filter((type) => type !== message.type) });
    }
    if (message._tag === "Ignored") return $.model;
    if (message._tag === "Written") return $.evolve({ seen: Math.max($.model.seen, message.n) });
    if (message._tag === "Typed")
      return $.run(
        ChangeDraft.make({
          session: message.session,
          change: Change.Typed({ text: message.text }),
        }).pipe(Command.map(() => ComposerMessage.Written({ n: message.n }))),
      );
    if (message._tag === "Answered") {
      const ended = $.evolve({ asking: answered($.model.asking) });
      return message.outcome === "chosen"
        ? ended.run(ChangeDraft.make({ session: $.props.session, change: Change.Submitted() }))
        : ended;
    }
    if (message._tag === "Submitted" && asksForWorkspace($.reads.draft)) {
      if (waitingIn($.model.asking, $.props.session) !== null) return $.model;
      const asking = nextAsk($.model.asking, $.props.session);
      return $.evolve({ asking }).emit(ComposerEvent.NeedsWorkspace({ ask: asking.asks }));
    }
    if (message._tag === "RunChanged")
      return $.evolve({
        open:
          message.run === null
            ? null
            : { watched: message.watched, ...message.run, paused: message.paused },
      });
    if (message._tag === "LinkChanged") return $.evolve({ away: message.away });
    const changed = $.run(
      ChangeDraft.make({
        session: $.props.session,
        change: message._tag === "Discarded" ? Change.Cleared({ id: message.id }) : message,
      }),
    );
    return message._tag === "Removed" || message._tag === "Retried" || message._tag === "Discarded"
      ? changed.run(HtmlCommand.focus(Field, () => Component.noop))
      : changed;
  },
  view: (h, { asking, modelProblem, taking, open, away, seen }) => {
    const { draft, refusals, stop } = h.reads;
    const listed = AsyncResult.getOrElse(h.queries.panels, () => []);
    const items = AsyncResult.getOrElse(h.queries.row, () => h.reads.lastRow);
    const takenOver = draft.edit === undefined && listed.some(({ type }) => taking.includes(type));
    const { session, answer } = h.props;
    const started = draft.start !== null ? "" : undefined;
    const run = open?.watched === session ? open.run : null;
    const stopped = stop === null ? run : null;
    const button = buttonOf(draft, run, stopped, open?.paused === true);
    const unavailable = button === "Stopping" || (button === "Stop" && away);
    const root = h.div
      .class(styles.root)
      .attr("data-start", started)
      .onMount(
        WatchRun({ session }).pipe(
          Mount.map((watched) =>
            ComposerMessage.RunChanged({
              watched: watched.session,
              run: watched.run,
              paused: watched.paused,
            }),
          ),
        ),
      );
    const noModel = needsModel(draft) ? h.id("no-model") : undefined;
    const sendProps = {
      session,
      state: button,
      empty: draft.text.trim() === "" && draft.images.length === 0,
      disabled: unavailable || (button === "Send" && noModel !== undefined),
      ...(noModel === undefined ? {} : { describedBy: noModel }),
    };
    return FileDrop.FileDrop(h, {
      key: "drop",
      props: { multiple: true },
      onEmit: ({ files }) => ComposerMessage.Attached({ files }),
      view: (drop) =>
        drop.root(root).children(
          ...unsentMessages(h, {
            session,
            draft,
            retried: (id) => ComposerMessage.Retried({ id }),
            cleared: (id) => ComposerMessage.Cleared({ id }),
            discarded: (id) => ComposerMessage.Discarded({ id }),
          }),
          refusals.length > 0 &&
            h.div
              .class(styles.refusals)
              .attr("role", "alert")
              .children(...refusals.map((refusal) => h.p.class(styles.alert).children(refusal))),
          modelProblem !== null &&
            h.p.class(styles.alert, styles.refusals).attr("role", "alert").children(modelProblem),
          typeof stop === "string" &&
            h.p.class(styles.alert, styles.refusals).attr("role", "alert").children(stop),
          ...listed.map(({ type }) =>
            PanelView(type).render(h, {
              key: `${session}/${type}`,
              props: { session },
              onEmit: {
                Takes: () => ComposerMessage.PanelTook({ type }),
                Gives: () => ComposerMessage.PanelGave({ type }),
              },
              fallback: () =>
                h.span.onMount(
                  Absent({ type }).pipe(Mount.map(() => ComposerMessage.PanelFailed({ type }))),
                ),
            }),
          ),
          answer !== undefined &&
            answer.ask === waitingIn(asking, session) &&
            h.span
              .key(`answer-${answer.ask}`)
              .onMount(
                AnswerShown().pipe(
                  Mount.map(() => ComposerMessage.Answered({ outcome: answer.outcome })),
                ),
              ),
          !takenOver &&
            h.form
              .class(styles.composer)
              .attr("data-testid", "composer-ui/form")
              .on("submit", ComposerMessage.Ignored(), { preventDefault: true })
              .onMount(
                PastedFiles().pipe(Mount.map((files) => ComposerMessage.Attached({ files }))),
              )
              .children(
                draft.images.length > 0 &&
                  h.ul
                    .class(styles.images)
                    .attr("aria-label", "Attached images")
                    .children(
                      ...draft.images.map((image) =>
                        h.li
                          .key(image.id)
                          .class(styles.attached)
                          .children(
                            thumbnail(h, session, image),
                            h.button
                              .class(styles.remove)
                              .attr("type", "button")
                              .attr("aria-label", `Remove ${image.name}`)
                              .on("click", ComposerMessage.Removed({ id: image.id }))
                              .children(icon(h, "x", styles.icon)),
                          ),
                      ),
                    ),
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
                    "data-message-field": "",
                    "data-testid": "composer-ui/field",
                    "data-autofocus": "",
                  })
                  .on("typed", ({ session, text, n }) =>
                    ComposerMessage.Typed({ session, text, n }),
                  )
                  .on("entered", ({ held }) =>
                    held ? ComposerMessage.Ignored() : ComposerMessage.Submitted(),
                  )
                  .onMount(
                    MessageEditor({
                      session,
                      earlier: draft.earlier ?? [],
                      text: draft.text,
                      seen,
                    }),
                  ),
                h.div
                  .class(styles.row)
                  .attr("data-testid", "composer-ui/row")
                  .children(
                    ...rowGroups(h, {
                      items,
                      session,
                      button,
                      sendProps,
                      pressed: ComposerMessage.Pressed(),
                      attached: (files) => ComposerMessage.Attached({ files }),
                      reported: (problem) => ComposerMessage.ModelReported({ problem }),
                    }),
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
              ),
        ),
    });
  },
});
