import type * as Html from "effect/ui/html/Html";
import type { Answer, Option, Question as AskQuestion } from "../api.ts";
import { goLabel, hasAnswer, summary, unanswered } from "./answers.ts";
import styles from "./card.module.css";
import { Question } from "./commands.ts";
import { Message } from "./state.ts";

type H = Html.H<typeof Message.Type>;

const icon = (h: H, d: string) =>
  h.svg
    .class(styles.icon)
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.path.attr("d", d));

const iconButton = (
  h: H,
  {
    label,
    d,
    disabled,
    message,
  }: { label: string; d: string; disabled: boolean; message: typeof Message.Type },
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
    .children(icon(h, d));

export interface Place {
  readonly questions: ReadonlyArray<AskQuestion>;
  readonly answers: ReadonlyArray<Answer>;
  readonly page: number;
  readonly sending: boolean;
}

export const reviewing = ({ questions, page }: Place) =>
  questions.length > 1 && page === questions.length;

export const nav = (h: H, place: Place) => {
  const { questions, page, sending } = place;
  const many = questions.length > 1;
  const review = reviewing(place);
  return h.div.class(styles.nav).children(
    many
      ? iconButton(h, {
          label: "Previous question",
          d: "M15 5l-7 7 7 7",
          disabled: page === 0 || sending,
          message: Message.Went({ page: page - 1 }),
        })
      : h.span,
    many
      ? iconButton(h, {
          label: "Next question",
          d: "M9 5l7 7-7 7",
          disabled: review || sending,
          message: Message.Went({ page: page + 1 }),
        })
      : h.span,
    h.span
      .class(styles.count)
      .children(many ? (review ? "Review" : `${page + 1} of ${questions.length}`) : ""),
    iconButton(h, {
      label: "Close the questions",
      d: "M6 6l12 12M18 6L6 18",
      disabled: false,
      message: Message.Closed(),
    }),
  );
};

const heading = (h: H, id: string, text: string) =>
  h.h2.ref(Question).attrs({ id, tabindex: "-1" }).class(styles.question).children(text);

const optionRow = (h: H, { label, detail }: Option, picked: boolean) =>
  h.label
    .key(label)
    .class(styles.option)
    .children(
      h.input
        .attrs({ type: "radio", name: h.id("pick"), value: label })
        .checked(picked)
        .on("change", () => Message.Picked({ label })),
      h.span.children(label, detail !== undefined && h.small.children(detail)),
    );

export const questionPage = (h: H, id: string, { questions, answers, page }: Place) => {
  const current = questions[page];
  if (current === undefined) return false;
  const options = current.options ?? [];
  return h.div
    .key(String(page))
    .children(
      heading(h, id, current.question),
      options.length > 0 &&
        h.div
          .attrs({ role: "radiogroup", "aria-labelledby": id })
          .children(
            ...options.map((option) => optionRow(h, option, answers[page]?.pick === option.label)),
          ),
    );
};

export const reviewPage = (h: H, id: string, { questions, answers }: Place) =>
  h.div.children(
    heading(h, id, "Review your answers"),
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
