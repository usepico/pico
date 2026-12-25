import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import {
  offerIn,
  Pair,
  PairingAsk,
  PairingAsked,
  PairProblem,
  SavePairing,
  ScanCode,
  StartAgain,
  WhichPicoStatus,
} from "../api.ts";

const Message = UiSchema.TaggedEnum({
  Asked: { ask: PairingAsk },
  Closed: {},
  TypedLink: { link: Schema.String },
  TypedName: { name: Schema.String },
  Submitted: { confirmed: Schema.Boolean },
  Declined: {},
  FailedPair: { problem: PairProblem },
  PressedSave: {},
  PressedScan: {},
  Scanned: { text: Schema.NullOr(Schema.String) },
  FailedScan: { reason: Schema.String },
  PressedStartAgain: {},
});

const failureTexts: Record<
  Extract<PairProblem, { readonly _tag: "NotPaired" }>["failure"],
  string
> = {
  unreachable:
    "Can't reach the relay. Check this phone's internet connection and that the relay is running, then try again.",
  noAnswer:
    "pico didn't answer. Make sure pico is running on your computer with its relay turned on, then try again.",
  dropped: "The connection ended while pairing. Try again.",
  expired:
    "This link has expired. A pairing link lasts 10 minutes. Make a new one in pico on your computer.",
  refused:
    "This link no longer works: it was used, or a newer link, a restart of pico or a revoked phone has voided it. Make a new one in pico on your computer.",
};

const notALink =
  "That isn't a pico pairing link. Make one in pico on your computer and copy all of it.";

// pico refuses a pairing message over 4096 bytes.
const longestName = 64;

const Step = Schema.Union([
  Schema.TaggedStruct("Editing", {}),
  Schema.TaggedStruct("Confirming", {}),
  Schema.TaggedStruct("Pairing", { link: Schema.String }),
  // pico has paired the phone, and the phone could not save it.
  Schema.TaggedStruct("Unsaved", { problem: Schema.String, saving: Schema.Boolean }),
]);
const editing = Step.make({ _tag: "Editing" });
const confirming = Step.make({ _tag: "Confirming" });
const isBusy = ({ _tag }: typeof Step.Type) => _tag === "Pairing" || _tag === "Unsaved";

const replacesText =
  "This phone is already paired. Once it has paired with this link, it no longer uses the pico it is paired with now.";
const damagedText =
  "What this phone saved about its pairing could not be read. Once it has paired with this link, that is replaced.";

// The pairing page. It covers the app while it is open, and alone it is all the app shows.
export const PairPage = Html.component({
  name: "PairPage",
  props: Schema.Struct({ alone: Schema.Boolean, deviceName: Schema.String }),
  model: Schema.Struct({
    open: Schema.Boolean,
    link: Schema.String,
    name: Schema.String,
    step: Step,
    // Why the last attempt or scan did not work.
    problem: Schema.NullOr(Schema.String),
  }),
  message: Message,
  queries: {
    pico: { query: WhichPicoStatus, args: () => ({}) },
    asked: {
      query: PairingAsked,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (ask) => (ask.nth === 0 ? undefined : Message.Asked({ ask })),
        }),
    },
  },
}).make({
  init: ($) => ({
    open: $.props.alone,
    link: "",
    name: $.props.deviceName.slice(0, longestName),
    step: editing,
    problem: null,
  }),
  update: {
    Asked: ($, { ask: { link } }) =>
      link === null
        ? $.evolve({ open: true })
        : $.evolve({
            open: true,
            link,
            problem: null,
            step: (step) => (step._tag === "Confirming" ? editing : step),
          }),
    Closed: ($) =>
      $.props.alone || $.model.step._tag === "Pairing"
        ? $.model
        : $.evolve({
            open: false,
            problem: null,
            step: (step) => (step._tag === "Unsaved" ? step : editing),
          }),
    TypedLink: ($, { link }) => $.evolve({ link, problem: null, step: editing }),
    TypedName: ($, { name }) => $.evolve({ name }),
    Submitted: ($, { confirmed }) => {
      const { link, name, step } = $.model;
      const offer = Option.getOrUndefined(offerIn(link));
      if (offer === undefined || isBusy(step)) return $.model;
      const pico = Option.getOrUndefined(AsyncResult.value($.queries.pico));
      const replaces = pico?._tag !== "None" && pico?._tag !== "Unpaired";
      if (replaces && !confirmed) return $.evolve({ step: confirming, problem: null });
      return $.evolve({ step: Step.make({ _tag: "Pairing", link }), problem: null }).run(
        Pair.make({ offer, deviceName: name.trim() || "iPhone" }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: (problem) => Message.FailedPair({ problem }),
          }),
        ),
      );
    },
    Declined: ($) => $.evolve({ step: editing }),
    FailedPair: ($, { problem }) => {
      const { step, link } = $.model;
      if (problem._tag === "NotSaved")
        return $.evolve({
          step: Step.make({ _tag: "Unsaved", problem: problem.problem, saving: false }),
        });
      // A link that was opened meanwhile is in the field now, and this says nothing about that one.
      const same = step._tag === "Pairing" && step.link === link;
      return $.evolve({ step: editing, problem: same ? failureTexts[problem.failure] : null });
    },
    PressedSave: ($) =>
      $.evolve({
        step: (step) => (step._tag === "Unsaved" ? { ...step, saving: true } : step),
      }).run(
        SavePairing.make().pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: (problem) => Message.FailedPair({ problem }),
          }),
        ),
      ),
    PressedScan: ($) =>
      $.evolve({ problem: null }).run(
        ScanCode.make().pipe(
          Command.match({
            onSuccess: (text) => Message.Scanned({ text }),
            onFailure: (reason) => Message.FailedScan({ reason }),
          }),
        ),
      ),
    Scanned: ($, { text }) =>
      text === null ? $.model : $.evolve({ link: text, problem: null, step: editing }),
    FailedScan: ($, { reason }) => $.evolve({ problem: reason }),
    PressedStartAgain: ($) => $.run(StartAgain.make().pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const { alone } = h.props;
    const { link, step } = model;
    const pico = Option.getOrUndefined(AsyncResult.value(h.queries.pico));
    const busy = isBusy(step);
    const close =
      !alone &&
      h.button
        .key("close")
        .attr("type", "button")
        .disabled(step._tag === "Pairing")
        .on("click", Message.Closed())
        .children("Close");
    const page = h.dialog
      .class("pico-pair")
      .attr("aria-labelledby", h.id("title"))
      .modal(alone || model.open)
      .on("cancel", Message.Closed());
    // Takes the focus as the page opens, so that the keyboard does not come up over the form.
    const title = h.h1
      .attrs({ id: h.id("title"), tabindex: "-1", autofocus: "" })
      .children("Pair this phone");
    if (pico?._tag === "HomeFile")
      return page.children(
        title,
        h.p(
          "bun run mobile started this app on the pico of its home, and the app stays with that one. To pair this phone, stop bun run mobile, close the app and open it again.",
        ),
        close,
      );
    const offer = Option.getOrUndefined(offerIn(link));
    return page.children(
      title,
      pico?._tag === "Unpaired" &&
        h.p.attr("role", "alert").children("This phone was unpaired. Pair it again to use pico."),
      pico?._tag === "Unreadable" &&
        h.div
          .attr("role", "alert")
          .children(
            h.p(`This phone could not read its saved pairing: ${pico.problem}`),
            h.button
              .attr("type", "button")
              .disabled(busy)
              .on("click", Message.PressedStartAgain())
              .children("Read it again"),
          ),
      h.p(
        "Make a pairing link in pico on your computer. Then scan its QR code with this phone, or paste the link here.",
      ),
      h.form
        .key("form")
        .attr("novalidate", "")
        .on("submit", Message.Submitted({ confirmed: false }))
        .children(
          h.label(
            "Pairing link",
            h.input
              .attrs({
                type: "text",
                inputmode: "url",
                autocapitalize: "none",
                autocomplete: "off",
                autocorrect: "off",
                spellcheck: "false",
                placeholder: "usepico://pair?offer=…",
              })
              .value(link)
              .disabled(busy)
              .on("input", ({ value }) => Message.TypedLink({ link: value })),
          ),
          offer !== undefined && h.p(`Relay: ${new URL(offer.relay).host}`),
          offer === undefined && link.trim() !== "" && h.p.attr("role", "alert").children(notALink),
          h.button
            .key("scan")
            .attr("type", "button")
            .disabled(busy)
            .on("click", Message.PressedScan())
            .children("Scan the QR code"),
          h.label(
            "This phone's name, as pico will list it",
            h.input
              .attrs({ type: "text", autocomplete: "off", maxlength: `${longestName}` })
              .value(model.name)
              .disabled(busy)
              .on("input", ({ value }) => Message.TypedName({ name: value })),
          ),
          model.problem !== null && h.p.attr("role", "alert").children(model.problem),
          (step._tag === "Editing" || step._tag === "Pairing") &&
            h.button
              .key("pair")
              .attr("type", "submit")
              .disabled(offer === undefined || busy)
              .children(busy ? "Pairing…" : "Pair"),
        ),
      step._tag === "Confirming" &&
        h.div
          .key("confirm")
          .attr("role", "alert")
          .children(
            h.p(pico?._tag === "Unreadable" ? damagedText : replacesText),
            h.button
              .attr("type", "button")
              .on("click", Message.Submitted({ confirmed: true }))
              .children("Pair and replace"),
            h.button.attr("type", "button").on("click", Message.Declined()).children("Keep it"),
          ),
      step._tag === "Unsaved" &&
        h.div
          .key("unsaved")
          .attr("role", "alert")
          .children(
            h.p(
              `pico paired this phone, but this phone could not save the pairing: ${step.problem}. If the app closes before it is saved, you need a new link.`,
            ),
            h.button
              .attr("type", "button")
              .disabled(step.saving)
              .on("click", Message.PressedSave())
              .children("Save again"),
          ),
      close,
    );
  },
});
