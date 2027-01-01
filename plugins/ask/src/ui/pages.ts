import type * as Html from "effect/ui/html/Html";
import { icon, type IconName } from "@usepico/ui/client";
import type { Answer, Option, Question as AskQuestion } from "../api.ts";
import { goLabel, hasAnswer, summary, unanswered } from "./answers.ts";
import styles from "./card.module.css";
import { Question } from "./commands.ts";
import { Message } from "./state.ts";

type H = Html.H<typeof Message.Type>;

const iconButton = (
  h: H,
  {
    label,
    name,
    disabled,
    message,
  }: { label: string; name: IconName; disabled: boolean; message: typeof Message.Type },
) =>
  (disabled
    ? h.button.class(styles.iconButton)
    : h.button.class(styles.iconButton).on("click", message)
  )
    .attrs({
      type: "button",
      "aria-label": label,
      "aria-disabled": disabled ? "true" : undefined,
    })
    .children(icon(h, name, styles.icon));

export interface Place {
  readonly questions: ReadonlyArray<AskQuestion>;
  readonly answers: ReadonlyArray<Answer>;
  readonly page: number;
  readonly sending: boolean;
}

const reviewing = ({ questions, page }: Place) => questions.length > 1 && page === questions.length;

export const nav = (h: H, place: Place) => {
  const { questions, page, sending } = place;
  const many = questions.length > 1;
  const review = reviewing(place);
  return h.div.class(styles.nav).children(
    many
      ? iconButton(h, {
          label: "Previous question",
          name: "chevron-left",
          disabled: page === 0 || sending,
          message: Message.Went({ page: page - 1 }),
        })
      : h.span,
    many
      ? iconButton(h, {
          label: "Next question",
          name: "chevron-right",
          disabled: review || sending,
          message: Message.Went({ page: page + 1 }),
        })
      : h.span,
    h.span
      .class(styles.count)
      .children(many ? (review ? "Review" : `${page + 1} of ${questions.length}`) : ""),
    iconButton(h, {
      label: "Close the questions",
      name: "x",
      disabled: false,
      message: Message.Closed(),
    }).attr("data-focus-handover", ""),
  );
};

const heading = (h: H, id: string | undefined, text: string, autofocus = false) =>
  (id === undefined
    ? h.h2
    : h.h2.ref(Question).attrs({
        id,
        tabindex: "-1",
        "data-focus-heir": "",
        "data-autofocus": autofocus ? "" : undefined,
      })
  )
    .class(styles.question)
    .children(text);

const optionRow = (h: H, name: string, { label, detail }: Option, picked: boolean) =>
  h.label
    .key(label)
    .class(styles.option)
    .children(
      h.input
        .attrs({ type: "radio", name, value: label })
        .checked(picked)
        .on("change", () => Message.Picked({ label })),
      h.span.children(label, detail !== undefined && h.small.children(detail)),
    );

// Every page lies on one grid cell, so the card keeps the height of its tallest page and the
// buttons stay where the finger is; the pages that are not shown are inert.
const pageOf = (h: H, key: string, shown: boolean) =>
  h.div
    .key(key)
    .class(styles.page)
    .attrs({
      "data-page": "",
      inert: shown ? undefined : "",
      "aria-hidden": shown ? undefined : "true",
    });

const questionPage = (h: H, id: string, { questions, answers, page }: Place, at: number) => {
  const current = questions[at];
  if (current === undefined) return false;
  const shown = page === at;
  const options = current.options ?? [];
  return pageOf(h, String(at), shown).children(
    heading(h, shown ? id : undefined, current.question),
    options.length > 0 &&
      h.div
        .attrs({ role: "radiogroup", "aria-labelledby": shown ? id : undefined })
        .children(
          ...options.map((option) =>
            optionRow(h, h.id(`pick-${at}`), option, answers[at]?.pick === option.label),
          ),
        ),
  );
};

const reviewPage = (h: H, id: string, { questions, answers, page }: Place) =>
  pageOf(h, "review", page === questions.length).children(
    heading(h, page === questions.length ? id : undefined, "Review your answers", true),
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
  );

export const pages = (h: H, id: string, place: Place) =>
  h.div
    .class(styles.pages)
    .children(
      ...place.questions.map((_, at) => questionPage(h, id, place, at)),
      place.questions.length > 1 && reviewPage(h, id, place),
    );

// The row under the page: the field for a note or an own answer and the primary button, or on the
// review the count of questions left and Send.
export const footer = (h: H, place: Place) => {
  const { questions, answers, page, sending } = place;
  const many = questions.length > 1;
  const review = reviewing(place);
  const answer = answers[page] ?? null;
  const sendOff = sending || answers.every((each) => !hasAnswer(each));
  const paging = many && !review;
  return h.div.class(styles.type).children(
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
            "data-autofocus": "",
            placeholder:
              answer?.pick === undefined ? "Pick one, or write your own answer" : "Add a note",
          })
          .value(answer?.text ?? "")
          .on("input", ({ value }) => Message.Typed({ text: value })),
    h.button
      .class(styles.go, paging && !hasAnswer(answer) ? styles.quiet : undefined)
      .attrs({ type: "submit", "aria-disabled": !paging && sendOff ? "true" : undefined })
      .children(
        paging
          ? goLabel(hasAnswer(answer), page === questions.length - 1)
          : sending
            ? "Sending…"
            : "Send",
      ),
  );
};

export const reopenLine = (h: H, count: number) =>
  h.div
    .class(styles.reopen)
    .attr("data-testid", "ask/reopen")
    .children(
      h.span.children(
        count === 1 ? "1 question is waiting for you" : `${count} questions are waiting for you`,
      ),
      h.button
        .class(styles.link)
        .attr("type", "button")
        .on("click", Message.Reopened())
        .children("Open"),
    );
