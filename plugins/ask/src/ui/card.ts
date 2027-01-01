import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Html from "effect/ui/html/Html";
import { PanelEvent, PanelView } from "@usepico/composer-ui/api";
import { Daemon } from "@usepico/ui/client";
import { panelType } from "../api.ts";
import { answersFor, hasAnswer, withPick, withText } from "./answers.ts";
import styles from "./card.module.css";
import { focusQuestion, Save, sendOver, Watch } from "./commands.ts";
import { footer, nav, pages, reopenLine } from "./pages.ts";
import { Message, Model, wantsPlace } from "./state.ts";

const Panel = PanelView(panelType);

const viewOver = (daemon: typeof Daemon.Service) => {
  const Send = sendOver(daemon);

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
      taking: null,
      sending: false,
      problem: null,
    }),
    update: {
      Opened: ($, { ask, stored }) => {
        if (ask?.seq === $.model.ask?.seq && $.model.taking !== null) return $.model;
        const next: Model = {
          ...$.model,
          ask,
          answers: ask === null ? [] : answersFor(stored?.answers, ask.questions.length),
          page: 0,
          closed: stored?.closed ?? false,
          sending: false,
          problem: null,
        };
        const wants = wantsPlace(next);
        if (wants === $.model.taking) return $.set(next);
        return $.set({ ...next, taking: wants }).emit(
          wants ? PanelEvent.Takes() : PanelEvent.Gives(),
        );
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
          .emit(PanelEvent.Gives())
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
      const root = h.div.class(styles.root).onMount(Watch({ session: h.props.session }));
      if (ask === null) return root;
      if (closed) return root.children(reopenLine(h, ask.questions.length));
      const place = { questions: ask.questions, answers, page, sending };
      const id = h.id("question");
      return root.children(
        h.form
          .key(`${ask.seq}`)
          .class(styles.card)
          .attrs({ "data-ask-card": "", role: "group", "aria-labelledby": id })
          .on("submit", Message.Pressed())
          .children(
            nav(h, place),
            pages(h, id, place),
            problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
            footer(h, place),
          ),
      );
    },
  });
};

export const card = Layer.unwrap(Effect.map(Daemon, (daemon) => Panel.toLayer(viewOver(daemon))));
