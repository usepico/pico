import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as FileDrop from "effect/ui/kit/FileDrop";
import { ModelPicker } from "@usepico/models-ui/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { Composer, ComposerEvent, PanelView } from "../api.ts";
import { accept, PastedFiles } from "./attaching.ts";
import styles from "./composer.module.css";
import { asksForWorkspace, hasContent, needsModel } from "./draft.ts";
import { icon } from "./icons.ts";
import { Recorded, thumbnail } from "./device.ts";
import { Change, ChangeDraft, changes, SessionDraft, RunStop, SessionRefusals } from "./drafts.ts";
import { PanelList } from "./panels.ts";
import { buttonOf } from "./run.ts";
import { StopClicks, StopRun, WatchLink, WatchRun } from "./stopping.ts";

const ComposerMessage = UiSchema.TaggedEnum({
  ...changes,
  HeldEnter: {},
  AskSeen: {},
  Resumed: {},
  ModelReported: { problem: Schema.NullOr(Schema.String) },
  PanelTook: { type: Schema.String },
  PanelGave: { type: Schema.String, focus: Schema.Boolean },
  PanelFailed: { type: Schema.String },
  RunChanged: {
    watched: SessionId,
    run: Schema.NullOr(Schema.Struct({ session: SessionId, run: Seq })),
  },
  LinkChanged: { away: Schema.Boolean },
  StopClicked: { session: SessionId, run: Seq },
});

const Field = Html.ref("Field", "textarea");

// Fires once when its element is on the page: the element stands in for a panel that is not there.
const Absent = Mount.makeStream("pico/composer-ui/Absent", { args: { type: Schema.String } }, () =>
  Stream.make(undefined),
);

// Fires once when its element is on the page, which says that the page's answer to a request changed.
const Answered = Mount.makeStream("pico/composer-ui/Answered", { args: {} }, () =>
  Stream.make(undefined),
);

const unsentIn = ({ messages }: Draft) =>
  messages.flatMap(({ state, ...message }) =>
    state._tag === "Sending" || !hasContent(message)
      ? []
      : {
          ...message,
          reason: state._tag === "Failed" ? state.reason : "the window closed before pico answered",
        },
  );

export const ComposerView = Html.component({
  name: "Composer",
  props: Composer.props,
  // taking: the types of the panels that took the message field's place. asked: whether this composer asked
  // the page for a workspace to send to, and then whether the page is asking: a send waits only for an
  // answer it saw asked for.
  model: Schema.Struct({
    asked: Schema.Literals(["no", "waiting", "asking"]),
    modelProblem: Schema.NullOr(Schema.String),
    taking: Schema.Array(Schema.String),
    // The open run as the session's entries last said, and whether pico is away while the button is not Send.
    open: Schema.NullOr(Schema.Struct({ watched: SessionId, session: SessionId, run: Seq })),
    away: Schema.Boolean,
  }),
  queries: { panels: { query: PanelList, args: () => ({}) } },
  message: ComposerMessage,
  events: ComposerEvent,
  reads: {
    draft: { owner: SessionDraft, select: (_model, { session }) => session },
    refusals: { owner: SessionRefusals, select: (_model, { session }) => session },
    stop: {
      owner: RunStop,
      select: ({ open }, { session }) => (open?.watched === session ? open.run : null),
    },
  },
}).make({
  init: () => ({
    asked: "no",
    modelProblem: null,
    taking: [],
    open: null,
    away: false,
  }),
  update: ($, message) => {
    if (message._tag === "ModelReported") return $.evolve({ modelProblem: message.problem });
    if (message._tag === "PanelTook")
      return $.evolve({
        taking: [...$.model.taking.filter((type) => type !== message.type), message.type],
      });
    if (message._tag === "PanelFailed" || message._tag === "PanelGave") {
      const given = $.evolve({ taking: $.model.taking.filter((type) => type !== message.type) });
      return message._tag === "PanelGave" && message.focus
        ? given.run(HtmlCommand.focus(Field, () => Component.noop))
        : given;
    }
    if (message._tag === "HeldEnter") return $.model;
    if (message._tag === "AskSeen") return $.evolve({ asked: "asking" });
    if (message._tag === "Resumed") {
      const resumed = $.evolve({ asked: "no" });
      return $.reads.draft.start?.workspace == null
        ? resumed
        : resumed.run(ChangeDraft.make({ session: $.props.session, change: Change.Submitted() }));
    }
    if (message._tag === "Submitted" && asksForWorkspace($.reads.draft))
      return $.evolve({ asked: $.model.asked === "no" ? "waiting" : $.model.asked }).emit(
        ComposerEvent.NeedsWorkspace(),
      );
    if (message._tag === "RunChanged")
      return $.evolve({
        open: message.run === null ? null : { watched: message.watched, ...message.run },
      });
    if (message._tag === "LinkChanged") return $.evolve({ away: message.away });
    if (message._tag === "StopClicked")
      return $.run(
        StopRun.make({ session: message.session, run: message.run }).pipe(
          Command.map(() => Component.noop),
        ),
      );
    const changed = $.run(ChangeDraft.make({ session: $.props.session, change: message }));
    return message._tag === "Removed"
      ? changed.run(HtmlCommand.focus(Field, () => Component.noop))
      : changed;
  },
  view: (h, { asked, modelProblem, taking, open, away }) => {
    const { draft, refusals, stop } = h.reads;
    const listed = AsyncResult.getOrElse(h.queries.panels, () => []);
    const takenOver = listed.some(({ type }) => taking.includes(type));
    const { session } = h.props;
    const started = draft.start !== null ? "" : undefined;
    const run = open?.watched === session ? open.run : null;
    const stopped = stop === null ? run : null;
    const button = buttonOf(draft, run, stopped);
    const unavailable = button === "Stopping" || (button === "Stop" && away);
    const root = h.div
      .class(styles.root)
      .attr("data-start", started)
      .onMount(
        WatchRun({ session }).pipe(
          Mount.map((watched) =>
            ComposerMessage.RunChanged({ watched: watched.session, run: watched.run }),
          ),
        ),
      );
    const noModel = needsModel(draft) ? h.id("no-model") : undefined;
    return FileDrop.FileDrop(h, {
      key: "drop",
      props: { multiple: true },
      onEmit: ({ files }) => ComposerMessage.Attached({ files }),
      view: (drop) =>
        drop.root(root).children(
          ...unsentIn(draft).map(({ id, text, images, reason }) =>
            h.div
              .key(id)
              .class(styles.unsent)
              .attr("aria-label", "Unsent message")
              .onMount(
                Recorded({ session, id }).pipe(Mount.map(() => ComposerMessage.Cleared({ id }))),
              )
              .children(
                h.p.class(styles.alert).attr("role", "alert").children(`Sending failed: ${reason}`),
                images.length > 0 &&
                  h.div
                    .class(styles.images)
                    .children(...images.map((image) => thumbnail(h, session, image).key(image.id))),
                text !== "" && h.p.class(styles.unsentText).children(text),
                h.button
                  .class(styles.secondary)
                  .attr("type", "button")
                  .on("click", ComposerMessage.Retried({ id }))
                  .children("Retry"),
                h.button
                  .class(styles.secondary)
                  .attr("type", "button")
                  .on("click", ComposerMessage.Cleared({ id }))
                  .children("Discard"),
              ),
          ),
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
                Gives: ({ focus }) => ComposerMessage.PanelGave({ type, focus }),
              },
              fallback: () =>
                h.span.onMount(
                  Absent({ type }).pipe(Mount.map(() => ComposerMessage.PanelFailed({ type }))),
                ),
            }),
          ),
          asked === "waiting" &&
            h.props.asking === true &&
            h.span
              .key("asking")
              .onMount(Answered().pipe(Mount.map(() => ComposerMessage.AskSeen()))),
          asked === "asking" &&
            h.props.asking !== true &&
            h.span
              .key("asked")
              .onMount(Answered().pipe(Mount.map(() => ComposerMessage.Resumed()))),
          !takenOver &&
            h.form
              .class(styles.composer)
              .on("submit", ComposerMessage.Submitted())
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
                              .children(icon(h, "x")),
                          ),
                      ),
                    ),
                h.textarea
                  .ref(Field)
                  .class(styles.field)
                  .attrs({
                    "aria-label": "Message",
                    "data-message-field": "",
                    "aria-describedby": noModel,
                    "data-autofocus": draft.start === null ? undefined : "",
                    placeholder: "Message pico",
                    rows: "1",
                  })
                  .value(draft.text)
                  .on("input", ({ value }) => ComposerMessage.Typed({ text: value }))
                  .on(
                    "keydown",
                    ({ key, shift, composing, repeat }) =>
                      key === "Enter" && !shift && !composing
                        ? repeat
                          ? ComposerMessage.HeldEnter()
                          : ComposerMessage.Submitted()
                        : undefined,
                    { preventDefault: true },
                  ),
                h.div.class(styles.row).children(
                  h.label
                    .class(styles.attach)
                    .attr("title", "Attach images")
                    .children(
                      icon(h, "plus"),
                      h.input
                        .class(styles.hidden)
                        .attrs({
                          type: "file",
                          accept,
                          multiple: "",
                          "aria-label": "Attach images",
                        })
                        .value("")
                        .on("change", ({ files }) => ComposerMessage.Attached({ files })),
                    ),
                  ModelPicker.render(h, {
                    key: "model",
                    props: { session },
                    onEmit: ({ problem }) => ComposerMessage.ModelReported({ problem }),
                    fallback: () => h.span(),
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
                  h.button
                    .class(styles.send)
                    .attrs({
                      type: button === "Send" ? "submit" : "button",
                      disabled: button === "Send" && noModel !== undefined ? "" : undefined,
                      "aria-disabled": unavailable ? "true" : undefined,
                      "aria-describedby": noModel,
                      "data-stop": button === "Send" ? undefined : "",
                    })
                    .on(
                      "keydown",
                      ({ key, repeat }) =>
                        key !== "Enter" || !repeat ? undefined : ComposerMessage.HeldEnter(),
                      { preventDefault: true },
                    )
                    .onMount(
                      StopClicks({
                        open: button === "Stop" && !unavailable && open !== null ? open : null,
                      }).pipe(Mount.map((clicked) => ComposerMessage.StopClicked(clicked))),
                    )
                    .children(
                      icon(h, button === "Send" ? "arrow-up" : "stop"),
                      h.span.class(styles.hidden).children(button),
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
