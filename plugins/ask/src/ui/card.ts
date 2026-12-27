import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { PanelEvent, PanelView } from "@usepico/composer-ui/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, Entries } from "@usepico/ui/client";
import { Answer, AskApi, OpenAsk, panelType } from "../api.ts";
import { openAsk } from "../open.ts";
import {
  answersFor,
  goLabel,
  hasAnswer,
  summary,
  unanswered,
  withPick,
  withText,
} from "./answers.ts";
import styles from "./card.module.css";
import { keepOnly, load, save, Stored } from "./stored.ts";

export const Panel = PanelView(panelType);

const Message = UiSchema.TaggedEnum({
  Opened: { ask: Schema.NullOr(OpenAsk), stored: Schema.NullOr(Stored) },
  Probed: { field: Schema.Boolean, inside: Schema.Boolean },
  Picked: { label: Schema.String },
  Typed: { text: Schema.String },
  Pressed: {},
  Went: { page: Schema.Int },
  Closed: {},
  Reopened: {},
  Refused: { message: Schema.String },
  Delivered: {},
});

// The open ask of the session and what the device kept of it, each time the session's entries
// change it.
const Watch = Mount.makeStream(
  "pico/ask/Watch",
  { args: { session: SessionId } },
  (_element, { session }) =>
    Stream.unwrap(Entries.useSync((entries) => entries.of(session))).pipe(
      Stream.map(openAsk),
      Stream.changes,
      Stream.map((ask) => {
        keepOnly(session, ask?.seq ?? null);
        return Message.Opened({ ask, stored: ask === null ? null : load(session, ask.seq) });
      }),
      Stream.catch(() => Stream.empty),
    ),
);

const Question = Html.ref("Question", "h2");

// The browser's own, which the types this package is checked with leave out.
interface Focused {
  readonly matches: (selector: string) => boolean;
  readonly closest: (selector: string) => unknown;
}
const focused = () =>
  (globalThis as unknown as { readonly document: { readonly activeElement: Focused | null } })
    .document.activeElement;

const Probe = Command.make("pico/ask/Probe", {}, () =>
  Effect.sync(() => {
    const active = focused();
    return Message.Probed({
      field: active?.matches("[data-message-field]") ?? false,
      inside: active?.closest("[data-ask-card]") != null,
    });
  }),
);

const Save = Command.make(
  "pico/ask/Save",
  { args: { session: SessionId, ask: Seq, stored: Stored } },
  ({ session, ask, stored }) =>
    Effect.sync(() => {
      save(session, ask, stored);
      return Component.noop;
    }),
);

const Model = Schema.Struct({
  ask: Schema.NullOr(OpenAsk),
  answers: Schema.Array(Answer),
  page: Schema.Int,
  closed: Schema.Boolean,
  // Whether the card takes the message field's place, as the composer last heard.
  taking: Schema.Boolean,
  // Why the card has not taken or given the place yet: waits for the probe of the focus.
  probing: Schema.Boolean,
  sending: Schema.Boolean,
  problem: Schema.NullOr(Schema.String),
});
type Model = typeof Model.Type;

const wantsPlace = ({ ask, closed }: Model) => ask !== null && !closed;

const focusQuestion = () => HtmlCommand.focus(Question, () => Component.noop);

const failedText = (failed: {
  readonly _tag: string;
  readonly message?: string;
  readonly reason?: string;
}) => `Not sent: ${failed.message ?? failed.reason ?? failed._tag}`;

const viewOver = (daemon: typeof Daemon.Service) => {
  const Send = Command.make(
    "pico/ask/Send",
    { args: { session: SessionId, ask: Seq, answers: Schema.Array(Answer) } },
    ({ session, ask, answers }) =>
      daemon.call(AskApi.actions.answer, { session, ask, answers }).pipe(
        Effect.match({
          onSuccess: (sent) =>
            sent._tag === "Sent"
              ? Message.Delivered()
              : sent._tag === "Refused"
                ? Message.Refused({ message: sent.message })
                : Message.Refused({ message: "The session no longer exists." }),
          onFailure: (failed) => Message.Refused({ message: failedText(failed) }),
        }),
      ),
  );

  return Html.component({
    name: "AskCard",
    props: Panel.props,
    model: Model,
    message: Message,
    events: PanelEvent,
  }).make({
    init: () => ({
      ask: null,
      answers: [],
      page: 0,
      closed: false,
      taking: false,
      probing: false,
      sending: false,
      problem: null,
    }),
    update: {
      Opened: ($, { ask, stored }) => {
        const same = ask?.seq === $.model.ask?.seq;
        if (same) return $.model;
        const next: Model = {
          ...$.model,
          ask,
          answers: ask === null ? [] : answersFor(stored?.answers, ask.questions.length),
          page: 0,
          closed: stored?.closed ?? false,
          sending: false,
          problem: null,
        };
        const moves = wantsPlace(next) !== $.model.taking;
        return moves
          ? $.set({ ...next, probing: true }).run(
              Probe.make().pipe(Command.map((probed) => probed)),
            )
          : $.set(next);
      },
      Probed: ($, { field, inside }) => {
        const wants = wantsPlace($.model);
        if (!$.model.probing) return $.model;
        const next = { ...$.model, probing: false, taking: wants };
        if (wants === $.model.taking) return $.set(next);
        return wants
          ? field
            ? $.set(next).emit(PanelEvent.Takes()).run(focusQuestion())
            : $.set(next).emit(PanelEvent.Takes())
          : $.set(next).emit(PanelEvent.Gives({ focus: inside }));
      },
      Picked: ($, { label }) => {
        const { ask } = $.model;
        if (ask === null) return $.model;
        const answers = withPick($.model.answers, $.model.page, label);
        return $.set({ ...$.model, answers, problem: null }).run(
          Save.make({
            session: $.props.session,
            ask: ask.seq,
            stored: { answers, closed: $.model.closed },
          }),
        );
      },
      Typed: ($, { text }) => {
        const { ask } = $.model;
        if (ask === null) return $.model;
        const answers = withText($.model.answers, $.model.page, text);
        return $.set({ ...$.model, answers, problem: null }).run(
          Save.make({
            session: $.props.session,
            ask: ask.seq,
            stored: { answers, closed: $.model.closed },
          }),
        );
      },
      Pressed: ($) => {
        const { ask, page, answers, sending } = $.model;
        if (ask === null || sending) return $.model;
        const many = ask.questions.length > 1;
        if (many && page < ask.questions.length)
          return $.set({ ...$.model, page: page + 1 }).run(focusQuestion());
        if (answers.every((answer) => !hasAnswer(answer))) return $.model;
        return $.set({ ...$.model, sending: true, problem: null }).run(
          Send.make({ session: $.props.session, ask: ask.seq, answers }),
        );
      },
      Went: ($, { page }) =>
        $.model.ask === null || $.model.sending
          ? $.model
          : $.set({ ...$.model, page }).run(focusQuestion()),
      Closed: ($) => {
        const { ask } = $.model;
        if (ask === null) return $.model;
        return $.set({ ...$.model, closed: true, taking: false })
          .emit(PanelEvent.Gives({ focus: true }))
          .run(
            Save.make({
              session: $.props.session,
              ask: ask.seq,
              stored: { answers: $.model.answers, closed: true },
            }),
          );
      },
      Reopened: ($) => {
        const { ask } = $.model;
        if (ask === null) return $.model;
        return $.set({ ...$.model, closed: false, taking: true })
          .emit(PanelEvent.Takes())
          .run(
            Save.make({
              session: $.props.session,
              ask: ask.seq,
              stored: { answers: $.model.answers, closed: false },
            }),
          )
          .run(focusQuestion());
      },
      Refused: ($, { message }) => $.evolve({ sending: false, problem: message }),
      Delivered: ($) => $.model,
    },
    view: (h, model) => {
      const { ask, answers, page, closed, sending, problem } = model;
      const root = h.div
        .class(styles.root)
        .onMount(Watch({ session: h.props.session }).pipe(Mount.map((opened) => opened)));
      if (ask === null) return root;
      const { questions } = ask;
      const many = questions.length > 1;
      const review = many && page === questions.length;
      if (closed)
        return root.children(
          h.div
            .class(styles.reopen)
            .children(
              h.span.children(
                questions.length === 1
                  ? "1 question is waiting for you"
                  : `${questions.length} questions are waiting for you`,
              ),
              h.button
                .class(styles.link)
                .attr("type", "button")
                .on("click", Message.Reopened())
                .children("Open"),
            ),
        );
      const current = questions[page];
      const answer = answers[page] ?? null;
      const heading = h.id("question");
      const empty = answers.every((each) => !hasAnswer(each));
      const sendOff = sending || empty;
      const icon = (d: string) =>
        h.svg
          .class(styles.icon)
          .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
          .children(h.path.attr("d", d));
      const iconButton = (
        label: string,
        d: string,
        disabled: boolean,
        onClick: typeof Message.Type,
      ) =>
        (disabled
          ? h.button.class(styles.iconButton)
          : h.button.class(styles.iconButton).on("click", onClick)
        )
          .attrs({
            type: "button",
            "aria-label": label,
            "aria-disabled": disabled ? "true" : undefined,
          })
          .children(icon(d));
      return root.children(
        h.form
          .class(styles.card)
          .attrs({ "data-ask-card": "", role: "group", "aria-labelledby": heading })
          .on("submit", Message.Pressed())
          .children(
            h.div
              .class(styles.nav)
              .children(
                many
                  ? iconButton(
                      "Previous question",
                      "M15 5l-7 7 7 7",
                      page === 0 || sending,
                      Message.Went({ page: page - 1 }),
                    )
                  : h.span,
                many
                  ? iconButton(
                      "Next question",
                      "M9 5l7 7-7 7",
                      review || sending,
                      Message.Went({ page: page + 1 }),
                    )
                  : h.span,
                h.span
                  .class(styles.count)
                  .children(many ? (review ? "Review" : `${page + 1} of ${questions.length}`) : ""),
                iconButton("Close the questions", "M6 6l12 12M18 6L6 18", false, Message.Closed()),
              ),
            review
              ? h.div.children(
                  h.h2
                    .ref(Question)
                    .attrs({ id: heading, tabindex: "-1" })
                    .class(styles.question)
                    .children("Review your answers"),
                  h.ul.class(styles.review).children(
                    ...questions.map((each, at) =>
                      h.li.key(String(at)).children(
                        h.button
                          .class(styles.reviewItem)
                          .attr("type", "button")
                          .on("click", Message.Went({ page: at }))
                          .children(
                            h.small.children(`${at + 1}. ${each.question}`),
                            h.span
                              .class(hasAnswer(answers[at]) ? undefined : styles.none)
                              .children(summary(answers[at] ?? null)),
                          ),
                      ),
                    ),
                  ),
                )
              : current !== undefined &&
                  h.div.key(String(page)).children(
                    h.h2
                      .ref(Question)
                      .attrs({ id: heading, tabindex: "-1" })
                      .class(styles.question)
                      .children(current.question),
                    (current.options?.length ?? 0) > 0 &&
                      h.div.attrs({ role: "radiogroup", "aria-labelledby": heading }).children(
                        ...(current.options ?? []).map(({ label, detail }) =>
                          h.label
                            .key(label)
                            .class(styles.option)
                            .children(
                              h.input
                                .attrs({ type: "radio", name: h.id("pick"), value: label })
                                .checked(answer?.pick === label)
                                .on("change", () => Message.Picked({ label })),
                              h.span.children(
                                label,
                                detail !== undefined && h.small.children(detail),
                              ),
                            ),
                        ),
                      ),
                  ),
            problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
            h.div.class(styles.type).children(
              review
                ? h.span
                    .class(styles.hint)
                    .children(
                      unanswered(answers) > 0
                        ? `${unanswered(answers)} not answered. You can still send.`
                        : "Tap a question to change its answer.",
                    )
                : h.input
                    .class(styles.text)
                    .attrs({
                      type: "text",
                      autocomplete: "off",
                      "aria-label": "Your own answer",
                      placeholder:
                        answer?.pick === undefined
                          ? "Pick one, or write your own answer"
                          : "Add a note",
                    })
                    .value(answer?.text ?? "")
                    .on("input", ({ value }) => Message.Typed({ text: value })),
              h.button
                .class(styles.go, many && !review && !hasAnswer(answer) ? styles.quiet : undefined)
                .attrs({
                  type: "submit",
                  "aria-disabled": (many && !review ? false : sendOff) ? "true" : undefined,
                })
                .children(
                  many && !review
                    ? goLabel(hasAnswer(answer), page === questions.length - 1)
                    : sending
                      ? "Sending…"
                      : "Send",
                ),
            ),
          ),
      );
    },
  });
};

export const card = Layer.unwrap(Effect.map(Daemon, (daemon) => Panel.toLayer(viewOver(daemon))));
