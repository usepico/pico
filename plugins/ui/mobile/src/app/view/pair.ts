import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import {
  CloseForm,
  offerIn,
  Pair,
  PairingAsk,
  PairingAsked,
  PairProblem,
  SavePairing,
  ScanCode,
} from "../../page/api.ts";

const Message = UiSchema.TaggedEnum({
  Asked: { ask: PairingAsk },
  Closed: {},
  Left: {},
  TypedLink: { link: Schema.String },
  TypedName: { name: Schema.String },
  Submitted: {},
  Paired: {},
  FailedPair: { problem: PairProblem },
  PressedSave: {},
  PressedScan: {},
  Scanned: { text: Schema.NullOr(Schema.String) },
  FailedScan: { reason: Schema.String },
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
  Schema.TaggedStruct("Pairing", {}),
  // pico has paired the phone, and the phone could not keep the host.
  Schema.TaggedStruct("Unsaved", { problem: Schema.String, saving: Schema.Boolean }),
]);
const editing = Step.make({ _tag: "Editing" });
const pairing = Step.make({ _tag: "Pairing" });
const isBusy = ({ _tag }: typeof Step.Type) => _tag === "Pairing" || _tag === "Unsaved";

const scanning = ScanCode.make().pipe(
  Command.match({
    onSuccess: (text) => Message.Scanned({ text }),
    onFailure: (reason) => Message.FailedScan({ reason }),
  }),
);

// The form that adds a host. It covers the Hosts screen while it is open.
export const PairPage = Html.component({
  name: "PairPage",
  props: Schema.Struct({ deviceName: Schema.String }),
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
    open: false,
    link: "",
    name: $.props.deviceName.slice(0, longestName),
    step: editing,
    problem: null,
  }),
  update: {
    Asked: ($, { ask: { link, scan } }) => {
      if (isBusy($.model.step)) return $.evolve({ open: true });
      const opened =
        link === null
          ? $.evolve({ open: true })
          : $.evolve({ open: true, link, problem: null, step: editing });
      return scan ? opened.run(scanning) : opened;
    },
    Closed: ($) =>
      $.model.step._tag === "Pairing"
        ? $.model
        : $.evolve({
            open: false,
            problem: null,
            step: (step) => (step._tag === "Unsaved" ? step : editing),
          }).run(
            CloseForm.make().pipe(
              Command.match({ onSuccess: () => Message.Left(), onFailure: () => Message.Left() }),
            ),
          ),
    Left: ($) => $.model,
    TypedLink: ($, { link }) => $.evolve({ link, problem: null, step: editing }),
    TypedName: ($, { name }) => $.evolve({ name }),
    Submitted: ($) => {
      const { link, name, step } = $.model;
      const offer = Option.getOrUndefined(offerIn(link));
      if (offer === undefined || isBusy(step)) return $.model;
      return $.evolve({ step: pairing, problem: null }).run(
        Pair.make({ offer, deviceName: name.trim() || "iPhone" }).pipe(
          Command.match({
            onSuccess: () => Message.Paired(),
            onFailure: (problem) => Message.FailedPair({ problem }),
          }),
        ),
      );
    },
    Paired: ($) => $.evolve({ open: false, link: "", problem: null, step: editing }),
    FailedPair: ($, { problem }) =>
      problem._tag === "NotSaved"
        ? $.evolve({
            step: Step.make({ _tag: "Unsaved", problem: problem.problem, saving: false }),
          })
        : $.evolve({ step: editing, problem: failureTexts[problem.failure] }),
    PressedSave: ($) =>
      $.evolve({
        step: (step) => (step._tag === "Unsaved" ? { ...step, saving: true } : step),
      }).run(
        SavePairing.make().pipe(
          Command.match({
            onSuccess: () => Message.Paired(),
            onFailure: (problem) => Message.FailedPair({ problem }),
          }),
        ),
      ),
    PressedScan: ($) => $.evolve({ problem: null }).run(scanning),
    Scanned: ($, { text }) =>
      text === null || isBusy($.model.step)
        ? $.model
        : $.evolve({ link: text, problem: null, step: editing }),
    FailedScan: ($, { reason }) => $.evolve({ problem: reason }),
  },
  view: (h, model) => {
    const { link, step } = model;
    const busy = isBusy(step);
    const close = h.button
      .key("close")
      .attr("type", "button")
      .class("pico-bar-slot pico-back")
      .attr("aria-label", "Close")
      .disabled(step._tag === "Pairing")
      .on("click", Message.Closed())
      .children(h.span.class("pico-chevron").attr("aria-hidden", "true"));
    const offer = Option.getOrUndefined(offerIn(link));
    return h.dialog
      .class("pico-pair")
      .attr("aria-labelledby", h.id("title"))
      .modal(model.open)
      .on("cancel", Message.Closed())
      .children(
        h.header.class("pico-bar").children(
          close,
          // Takes the focus as the form opens, so that the keyboard does not come up over it.
          h.h1.attrs({ id: h.id("title"), tabindex: "-1", autofocus: "" }).children("Add a host"),
          h.span.class("pico-bar-slot"),
        ),
        h.div.class("pico-pair-body").children(
          h.p(
            "To get a code, open Pair a phone in pico's settings on your computer, or run usepico pair in a terminal there. Then paste its link here, or scan its QR code with this phone.",
          ),
          h.form
            .key("form")
            .class("pico-form")
            .attr("novalidate", "")
            .on("submit", Message.Submitted())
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
              offer !== undefined &&
                h.p.class("pico-line").children(`Relay: ${new URL(offer.routes[0].relay).host}`),
              offer === undefined &&
                link.trim() !== "" &&
                h.p.class("pico-problem").attr("role", "alert").children(notALink),
              h.label(
                "This phone's name, as pico will list it",
                h.input
                  .attrs({ type: "text", autocomplete: "off", maxlength: `${longestName}` })
                  .value(model.name)
                  .disabled(busy)
                  .on("input", ({ value }) => Message.TypedName({ name: value })),
              ),
              model.problem !== null &&
                h.p.class("pico-problem").attr("role", "alert").children(model.problem),
              (step._tag === "Editing" || step._tag === "Pairing") &&
                h.button
                  .key("pair")
                  .class("pico-button pico-main")
                  .attr("type", "submit")
                  .disabled(offer === undefined || busy)
                  .children(busy ? "Pairing…" : "Pair"),
              h.button
                .key("scan")
                .class("pico-button pico-quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", Message.PressedScan())
                .children("Scan the QR code instead"),
            ),
          step._tag === "Unsaved" &&
            h.div
              .key("unsaved")
              .attr("role", "alert")
              .children(
                h.p(
                  `pico paired this phone, but this phone could not keep the host: ${step.problem}. If the app closes before it is kept, you need a new link.`,
                ),
                h.button
                  .class("pico-button pico-filled")
                  .attr("type", "button")
                  .disabled(step.saving)
                  .on("click", Message.PressedSave())
                  .children("Save again"),
              ),
        ),
      );
  },
});
