import type { Answer } from "../api.ts";

export const hasAnswer = (answer: Answer | undefined) =>
  answer !== null &&
  answer !== undefined &&
  (answer.pick !== undefined || (answer.text ?? "").trim() !== "");

const blank = (count: number): ReadonlyArray<Answer> => Array.from({ length: count }, () => null);

// The stored answers when they fit the questions, else one empty answer per question.
export const answersFor = (stored: ReadonlyArray<Answer> | undefined, count: number) =>
  stored !== undefined && stored.length === count ? stored : blank(count);

const normal = (answer: Answer): Answer => (hasAnswer(answer) ? answer : null);

export const withPick = (
  answers: ReadonlyArray<Answer>,
  at: number,
  pick: string,
): ReadonlyArray<Answer> =>
  answers.map((answer, index) => (index === at ? { ...answer, pick } : answer));

export const withText = (
  answers: ReadonlyArray<Answer>,
  at: number,
  text: string,
): ReadonlyArray<Answer> =>
  answers.map((answer, index) =>
    index === at
      ? normal({ ...(answer?.pick === undefined ? {} : { pick: answer.pick }), text })
      : answer,
  );

export const unanswered = (answers: ReadonlyArray<Answer>) =>
  answers.filter((answer) => !hasAnswer(answer)).length;

// What the primary button says on a page of several questions.
export const goLabel = (answered: boolean, last: boolean) =>
  !answered ? "Skip" : last ? "Review" : "Next";

export const summary = (answer: Answer) =>
  hasAnswer(answer)
    ? [answer?.pick, (answer?.text ?? "").trim()]
        .filter((part) => part !== undefined && part !== "")
        .join(". ")
    : "No answer";
