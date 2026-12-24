import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as FileDrop from "effect/ui/kit/FileDrop";
import { InputId } from "@usepico/loop/api";
import { ModelPicker } from "@usepico/models-ui/api";
import type { SessionId } from "@usepico/transcript/api";
import { Entries } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { Composer } from "../api.ts";
import { accept, isImage, notAnImage, PastedFiles } from "./attaching.ts";
import { Add, commands, Files, Hold, Release, Send } from "./commands.ts";
import styles from "./composer.module.css";
import { Attachment } from "./held-images.ts";

const Images = Schema.Array(Attachment);

const Message = Schema.Struct({ id: InputId, text: Schema.String, images: Images });
const Unsent = Schema.Struct({ ...Message.fields, reason: Schema.String });

const ComposerMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Attached: { files: Files },
  Held: { images: Images },
  Refused: { url: Schema.String, refusal: Schema.String },
  Removed: { url: Schema.String },
  Submitted: {},
  Prepared: Message.fields,
  Sent: { images: Images },
  FailedSend: { ...Unsent.fields, refused: Schema.Array(Schema.String) },
  Retried: { id: InputId },
  Cleared: { id: InputId },
  ModelReported: { problem: Schema.NullOr(Schema.String) },
});

const Field = Html.ref("Field", "textarea");

const NewInputId = Command.make(
  "pico/composer-ui/NewInputId",
  { args: { text: Schema.String, images: Images } },
  (draft) =>
    newUlid.pipe(Effect.map((id) => ComposerMessage.Prepared({ id: InputId.make(id), ...draft }))),
);

const addOf = (session: SessionId, image: Attachment) =>
  Add.make({ session, image }).pipe(
    Command.match({
      onSuccess: () => Component.noop,
      onFailure: (refusal) => ComposerMessage.Refused({ url: image.url, refusal }),
    }),
  );

// A retry sends the same id, so pico/loop/send records a message the daemon got before the failure
// once.
const sendOf = (session: SessionId, { id, text, images }: typeof Message.Type) =>
  Send.make({ session, id, text, images }).pipe(
    Command.match({
      onSuccess: () => ComposerMessage.Sent({ images }),
      onFailure: (failed) => ComposerMessage.FailedSend({ id, text, images, ...failed }),
    }),
  );

const recorded = (session: SessionId, id: InputId) =>
  Stream.unwrap(Entries.useSync((entries) => entries.of(session))).pipe(
    Stream.filter((entries) => entries.some(({ kind, key }) => kind === "input" && key === id)),
    Stream.take(1),
    Stream.catch(() => Stream.empty),
  );

const releaseOf = (images: ReadonlyArray<Attachment>) =>
  Release.make({ urls: images.map(({ url }) => url) });

const thumbnail = <M>(h: Html.H<M>, { name, url }: Attachment) =>
  h.img.class(styles.thumbnail).attr("alt", name).attr("title", name).attr("src", url);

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
  model: Schema.Struct({
    draft: Schema.String,
    images: Images,
    refusals: Schema.Array(Schema.String),
    unsent: Schema.Array(Unsent),
    modelProblem: Schema.NullOr(Schema.String),
  }),
  message: ComposerMessage,
})
  .make({
    init: () => ({ draft: "", images: [], refusals: [], unsent: [], modelProblem: null }),
    update: {
      ModelReported: ($, { problem }) => $.evolve({ modelProblem: problem }),
      Typed: ($, { text }) => $.evolve({ draft: text }),
      Attached: ($, { files }) => {
        const attached = $.evolve({
          refusals: files.filter((file) => !isImage(file)).map(notAnImage),
        });
        const images = files.filter(isImage);
        return images.length === 0
          ? attached
          : attached.run(
              Hold.make({ files: images }).pipe(
                Command.map((images) => ComposerMessage.Held({ images })),
              ),
            );
      },
      Held: ($, { images }) =>
        $.evolve({ images: (list) => [...list, ...images] }).run(
          ...images.map((image) => addOf($.props.session, image)),
        ),
      Refused: ($, { url, refusal }) => {
        const refused = $.model.images.filter((image) => image.url === url);
        if (refused.length === 0) return $.model;
        return $.evolve({
          images: (list) => list.filter((image) => image.url !== url),
          refusals: (list) => [...list, refusal],
        }).run(releaseOf(refused));
      },
      Removed: ($, { url }) =>
        $.evolve({ images: (list) => list.filter((image) => image.url !== url) }).run(
          Release.make({ urls: [url] }),
          HtmlCommand.focus(Field, () => Component.noop),
        ),
      Submitted: ($) => {
        const { draft, images } = $.model;
        const text = draft.trim() === "" ? "" : draft;
        if (text === "" && images.length === 0) return $.evolve({ refusals: [] });
        return $.evolve({ draft: "", images: [], refusals: [] }).run(
          NewInputId.make({ text, images }),
        );
      },
      Prepared: ($, message) => $.run(sendOf($.props.session, message)),
      Sent: ($, { images }) => $.run(releaseOf(images)),
      FailedSend: ($, { id, text, images, reason, refused }) => {
        const left = images.filter(({ url }) => !refused.includes(url));
        const failed =
          text === "" && left.length === 0
            ? $.evolve({ refusals: (list) => [...list, reason] })
            : $.evolve({
                unsent: (list) => [
                  ...list.filter((each) => each.id !== id),
                  { id, text, images: left, reason },
                ],
              });
        return failed.run(Release.make({ urls: refused }));
      },
      Retried: ($, { id }) => {
        const unsent = $.model.unsent.find((each) => each.id === id);
        if (unsent === undefined) return $.model;
        return $.evolve({ unsent: (list) => list.filter((each) => each.id !== id) }).run(
          sendOf($.props.session, unsent),
        );
      },
      Cleared: ($, { id }) => {
        const dropped = $.model.unsent.filter((each) => each.id === id);
        return $.evolve({ unsent: (list) => list.filter((each) => each.id !== id) }).run(
          releaseOf(dropped.flatMap(({ images }) => images)),
        );
      },
    },
    subscriptions: ({ props, model }) =>
      model.unsent.map(({ id }) =>
        Subscription.make("recorded", [props.session, id], () =>
          Stream.as(recorded(props.session, id), ComposerMessage.Cleared({ id })),
        ),
      ),
    view: (h, model) =>
      FileDrop.FileDrop(h, {
        key: "drop",
        props: { multiple: true },
        onEmit: ({ files }) => ComposerMessage.Attached({ files }),
        view: (drop) =>
          drop.root(h.div.class(styles.root)).children(
            ...model.unsent.map(({ id, text, images, reason }) =>
              h.div
                .key(id)
                .class(styles.unsent)
                .attr("aria-label", "Unsent message")
                .children(
                  h.p
                    .class(styles.alert)
                    .attr("role", "alert")
                    .children(`Sending failed: ${reason}`),
                  images.length > 0 &&
                    h.div
                      .class(styles.images)
                      .children(...images.map((image) => thumbnail(h, image).key(image.url))),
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
            model.refusals.length > 0 &&
              h.div
                .class(styles.refusals)
                .attr("role", "alert")
                .children(
                  ...model.refusals.map((refusal) => h.p.class(styles.alert).children(refusal)),
                ),
            model.modelProblem !== null &&
              h.p
                .class(styles.alert, styles.refusals)
                .attr("role", "alert")
                .children(model.modelProblem),
            h.form
              .class(styles.composer)
              .on("submit", ComposerMessage.Submitted())
              .onMount(
                PastedFiles().pipe(Mount.map((files) => ComposerMessage.Attached({ files }))),
              )
              .children(
                model.images.length > 0 &&
                  h.ul
                    .class(styles.images)
                    .attr("aria-label", "Attached images")
                    .children(
                      ...model.images.map((image) =>
                        h.li
                          .key(image.url)
                          .class(styles.attached)
                          .children(
                            thumbnail(h, image),
                            h.button
                              .class(styles.remove)
                              .attr("type", "button")
                              .attr("aria-label", `Remove ${image.name}`)
                              .on("click", ComposerMessage.Removed({ url: image.url }))
                              .children("×"),
                          ),
                      ),
                    ),
                h.textarea
                  .ref(Field)
                  .class(styles.field)
                  .attr("aria-label", "Message")
                  .attr("placeholder", "Message")
                  .attr("rows", "2")
                  .value(model.draft)
                  .on("input", ({ value }) => ComposerMessage.Typed({ text: value }))
                  .on(
                    "keydown",
                    ({ key, shift, composing }) =>
                      key === "Enter" && !shift && !composing
                        ? ComposerMessage.Submitted()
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
                    props: { session: h.props.session },
                    onEmit: ({ problem }) => ComposerMessage.ModelReported({ problem }),
                    fallback: () => h.span(),
                  }),
                  h.button.class(styles.send).attr("type", "submit").children("Send"),
                ),
              ),
          ),
      }),
  })
  .pipe(Component.provide(commands, { local: true }));
