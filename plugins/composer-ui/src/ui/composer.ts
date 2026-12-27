import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as FileDrop from "effect/ui/kit/FileDrop";
import { InputId } from "@usepico/loop/api";
import { ModelPicker } from "@usepico/models-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, type DraftImage, DraftImageId, Drafts, Entries } from "@usepico/ui/client";
import { Composer, PanelView } from "../api.ts";
import { accept, PastedFiles } from "./attaching.ts";
import styles from "./composer.module.css";
import { hasContent, needsModel } from "./draft.ts";
import { ChangeDraft, changes, SessionDraft, SessionRefusals } from "./drafts.ts";
import { PanelList } from "./panels.ts";

const ComposerMessage = UiSchema.TaggedEnum({
  ...changes,
  HeldEnter: {},
  ModelReported: { problem: Schema.NullOr(Schema.String) },
  PanelTook: { type: Schema.String },
  PanelGave: { type: Schema.String, focus: Schema.Boolean },
  PanelFailed: { type: Schema.String },
});

const Field = Html.ref("Field", "textarea");

// Fires once when its element is on the page: the element stands in for a panel that is not there.
const Absent = Mount.makeStream("pico/composer-ui/Absent", { args: { type: Schema.String } }, () =>
  Stream.make(undefined),
);

const Recorded = Mount.makeStream(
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

const thumbnail = <M>(h: Html.H<M>, session: SessionId, { id, name }: DraftImage) =>
  h.img
    .class(styles.thumbnail)
    .attr("alt", name)
    .attr("title", name)
    .onMount(Drawn({ session, id }));

const unsentIn = ({ messages }: Draft) =>
  messages.flatMap(({ state, ...message }) =>
    state._tag === "Sending" || !hasContent(message)
      ? []
      : {
          ...message,
          reason: state._tag === "Failed" ? state.reason : "the window closed before pico answered",
        },
  );

const clip = <M>(h: Html.H<M>) =>
  h.svg
    .class(styles.icon)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      h.path.attr(
        "d",
        "m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9",
      ),
    );

export const ComposerView = Html.component({
  name: "Composer",
  props: Composer.props,
  // taking: the types of the panels that took the message field's place.
  model: Schema.Struct({
    modelProblem: Schema.NullOr(Schema.String),
    taking: Schema.Array(Schema.String),
  }),
  queries: { panels: { query: PanelList, args: () => ({}) } },
  message: ComposerMessage,
  reads: {
    draft: { owner: SessionDraft, select: (_model, { session }) => session },
    refusals: { owner: SessionRefusals, select: (_model, { session }) => session },
  },
}).make({
  init: () => ({ modelProblem: null, taking: [] }),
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
    const changed = $.run(ChangeDraft.make({ session: $.props.session, change: message }));
    return message._tag === "Removed"
      ? changed.run(HtmlCommand.focus(Field, () => Component.noop))
      : changed;
  },
  view: (h, { modelProblem, taking }) => {
    const { draft, refusals } = h.reads;
    const listed = AsyncResult.getOrElse(h.queries.panels, () => []);
    const takenOver = listed.some(({ type }) => taking.includes(type));
    const { session } = h.props;
    const noModel = needsModel(draft) ? h.id("no-model") : undefined;
    return FileDrop.FileDrop(h, {
      key: "drop",
      props: { multiple: true },
      onEmit: ({ files }) => ComposerMessage.Attached({ files }),
      view: (drop) =>
        drop.root(h.div.class(styles.root)).children(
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
                              .children("×"),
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
                    placeholder: "Message",
                    rows: "2",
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
                      clip(h),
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
                  h.button
                    .class(styles.send)
                    .attrs({
                      type: "submit",
                      disabled: noModel === undefined ? undefined : "",
                      "aria-describedby": noModel,
                    })
                    .children("Send"),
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
