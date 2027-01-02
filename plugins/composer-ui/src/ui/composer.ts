import * as Option from "effect/Option";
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
import styles from "./composer.module.css";
import { Asking, AnswerShown, answered, nextAsk, notAsking, waitingIn } from "./asking.ts";
import { asksForWorkspace, needsModel } from "./draft.ts";
import { editAt } from "@usepico/ui/client";
import { LineOf, noLine, ShownLine } from "./slot/line.ts";
import { Recorded } from "./device.ts";
import {
  Change,
  ChangeDraft,
  ComposerMessage,
  RunStop,
  SessionDraft,
  SessionRefusals,
} from "./drafts.ts";
import { Field, bottomForm, continuesId } from "./bottom.ts";
import { slotView } from "./slot/slot.ts";
import { unsentMessages } from "./slot/unsent.ts";
import { Absent, PanelList } from "./panels.ts";
import { LastRow, RowList } from "./row/list.ts";
import { pressOf } from "./row/press.ts";
import { buttonOf } from "./run.ts";
import { StopRun, WatchRun } from "./stopping.ts";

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
    open: Schema.NullOr(Schema.Struct({ watched: SessionId, session: SessionId, run: Seq })),
    away: Schema.Boolean,
    line: ShownLine,
    // The number of the last change of the message field whose text the draft holds.
    seen: Schema.Finite,
  }),
  queries: {
    line: {
      query: LineOf,
      args: ({ props }) => ({ session: props.session }),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (line) => ComposerMessage.LineChanged({ line }),
        }),
    },
    panels: { query: PanelList, args: () => ({}) },
    row: { query: RowList, args: () => ({}) },
  },
  message: ComposerMessage,
  events: ComposerEvent,
  reads: {
    draft: { provider: SessionDraft, select: (_model, { session }) => session },
    refusals: {
      provider: SessionRefusals,
      select: (_model, { session }) => session,
    },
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
    line: noLine,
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
      return $.evolve({
        taking: $.model.taking.filter((type) => type !== message.type),
      });
    }
    if (message._tag === "Ignored") return $.model;
    if (message._tag === "LineChanged") return $.evolve({ line: message.line });
    // The bottom field folds while an edit is open, and attach and paste then go to the edit.
    const folded = $.props.edit === undefined && $.model.line.slot?.holds === "Editing";
    const edit =
      $.props.edit ??
      (folded && $.model.line.slot !== null ? { place: $.model.line.slot.place } : undefined);
    const about = edit === undefined ? {} : { edit };
    if (message._tag === "Escaped") {
      const held =
        $.props.edit === undefined ? undefined : editAt($.reads.draft, $.props.edit.place);
      const { slot } = $.model.line;
      if (held === undefined || slot === null) return $.model;
      const unchanged =
        held.text === slot.text &&
        held.images.length === slot.images &&
        held.images.every((image) => image.sent !== undefined);
      return $.run(
        ChangeDraft.make({
          session: $.props.session,
          change: unchanged ? Change.Dropped() : Change.Left(),
          ...about,
        }),
      );
    }
    if (message._tag === "Written") return $.evolve({ seen: Math.max($.model.seen, message.n) });
    if (message._tag === "Typed")
      return $.run(
        ChangeDraft.make({
          session: message.session,
          change: Change.Typed({ text: message.text }),
          ...about,
        }).pipe(Command.map(() => ComposerMessage.Written({ n: message.n }))),
      );
    if (message._tag === "Answered") {
      const ended = $.evolve({ asking: answered($.model.asking) });
      return message.outcome === "chosen"
        ? ended.run(
            ChangeDraft.make({
              session: $.props.session,
              change: Change.Submitted(),
              ...about,
            }),
          )
        : ended;
    }
    if (message._tag === "Submitted" && asksForWorkspace($.reads.draft)) {
      if (waitingIn($.model.asking, $.props.session) !== null) return $.model;
      const asking = nextAsk($.model.asking, $.props.session);
      return $.evolve({ asking }).emit(ComposerEvent.NeedsWorkspace({ ask: asking.asks }));
    }
    if (message._tag === "RunChanged")
      return $.evolve({
        open: message.run === null ? null : { watched: message.watched, ...message.run },
      });
    if (message._tag === "LinkChanged") return $.evolve({ away: message.away });
    const changed = $.run(
      ChangeDraft.make({
        session: $.props.session,
        change: message._tag === "Discarded" ? Change.Dismissed({ id: message.id }) : message,
        ...about,
      }),
    );
    return message._tag === "Removed" || message._tag === "Retried" || message._tag === "Discarded"
      ? changed.run(HtmlCommand.focus(Field, () => Component.noop))
      : changed;
  },
  view: (h, { asking, modelProblem, taking, open, away, line, seen }) => {
    const { draft, refusals, stop } = h.reads;
    const listed = AsyncResult.getOrElse(h.queries.panels, () => []);
    const items = AsyncResult.getOrElse(h.queries.row, () => h.reads.lastRow);
    const { session, answer, edit } = h.props;
    const folded = edit === undefined && line.slot?.holds === "Editing";
    // The panels draw for the bottom composer alone, and none takes the field's place while an older
    // version or an edit shows.
    const takenOver =
      edit === undefined && line.live && listed.some(({ type }) => taking.includes(type));
    const started = draft.start !== null ? "" : undefined;
    const run = open?.watched === session && line.live ? open.run : null;
    const stopped = stop === null ? run : null;
    const button = buttonOf(draft, run, stopped);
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
            }),
          ),
        ),
      );
    const noModel = needsModel(draft) ? h.id("no-model") : undefined;
    // A message that turns the conversation is on its way, or the slot on screen holds one that is not
    // in the session: the next send would take the wrong line back.
    const turning = draft.messages.some(
      ({ continues, state }) => continues !== undefined && state._tag === "Sending",
    );
    const describedBy =
      noModel ?? (edit === undefined && line.version !== null ? continuesId(session) : undefined);
    const sendProps = {
      session,
      state: button,
      empty: draft.text.trim() === "" && draft.images.length === 0,
      disabled:
        unavailable ||
        (button === "Send" && (noModel !== undefined || turning || line.slot?.holds === "Unsent")),
      ...(describedBy === undefined ? {} : { describedBy }),
    };
    if (edit !== undefined) return slotView(h, { session, edit, draft, refusals, turning, seen });
    return FileDrop.FileDrop(h, {
      key: "drop",
      props: { multiple: true },
      onEmit: ({ files }) => ComposerMessage.Attached({ files }),
      view: (drop) =>
        drop.root(root).children(
          ...draft.messages.flatMap(({ id, continues }) =>
            continues === undefined
              ? []
              : [
                  h.span
                    .key(`recorded ${id}`)
                    .class(styles.hidden)
                    .onMount(
                      Recorded({ session, id }).pipe(
                        Mount.map(() => ComposerMessage.Cleared({ id })),
                      ),
                    ),
                ],
          ),
          ...unsentMessages(h, {
            session,
            draft,
            retried: (id) => ComposerMessage.Retried({ id }),
            cleared: (id) => ComposerMessage.Cleared({ id }),
            discarded: (id) => ComposerMessage.Discarded({ id }),
          }),
          refusals.length > 0 &&
            !folded &&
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
            bottomForm(h, {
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
            }),
        ),
    });
  },
});
