import type { Answer, Question } from "./api.ts";

export const askText = {
  description: [
    "Ask the user to decide something. The user answers on a card in place of their message field, and the answer comes as their next message, maybe hours later. This call ends your turn.",
    "Use it for a decision only the user can make. Find out yourself what you can, by reading files or running commands, before you ask.",
    "Put every question you have into one call.",
    "Each question must make sense by itself, with the context the user needs, since they may read it after a long time away.",
    "Put the option you recommend first and say why in its detail. Give an option a detail only when its label does not explain itself.",
    "The user can always write an answer of their own, so add no Other option.",
  ].join(" "),
  questions: "One or more questions, shown together; the user answers them in one go.",
  question: "The question in full, so that it makes sense without the conversation before it.",
  options:
    "The choices the user can pick from, the one you recommend first. Leave it out for a question the user answers in their own words.",
  label: "What the user picks; short, and different from the other labels of this question.",
  detail: "Why this option, or what it means, when the label does not say.",
  answerDescription:
    "Answer the questions of one ask for the session's user: sends the answers as the user's next message, which starts a run. Sending an answer again for the same ask writes nothing and answers Sent, so a retry or a second window is safe. Answers Refused, writing nothing, with a message the user can read when the ask is no longer open: answered, replaced by newer questions, closed by a message the user sent instead, or rewound; a notice, an interrupt and the end of a run do not close it. Fails when an answer picks a label the question does not offer, when the number of answers differs from the number of questions, or when every answer is empty.",
  askSeq: "The seq of the ask entry, as the open ask shows it.",
  answers:
    "One per question, in order: null to skip it, else the label picked and the text written, either or both.",
} as const;

export const asked = {
  stored: "Asked. The answer comes as the user's next message.",
  replaced:
    " The questions you asked earlier were still open, and these replaced them. Ask the earlier ones again if you still need them.",
};

export const refusals = {
  answered: "These questions were answered already.",
  replaced: "Newer questions replaced these.",
  "moved-on": "You went on with a message, so these questions are closed.",
  rewound: "The conversation was rewound to before these questions.",
} as const;

export const invalid = {
  empty:
    'questions is empty. Pass one or more questions, such as {"questions":[{"question":"Which database?","options":[{"label":"Postgres"}]}]}.',
  blankQuestion: (at: number) => `questions[${at}].question is blank. Write the question in full.`,
  blankLabel: (at: number, option: number) =>
    `questions[${at}].options[${option}].label is blank. An option needs a label.`,
  repeatedLabel: (at: number, label: string) =>
    `questions[${at}].options has the label "${label}" twice. Give each option of a question its own label, as the user's pick is named by it.`,
};

export const answerInvalid = {
  count: (answers: number, questions: number) =>
    `answers has ${answers} items for ${questions} questions. Send one item per question, null to skip it.`,
  unknownPick: (at: number, pick: string) =>
    `answers[${at}].pick is "${pick}", which questions[${at}] does not offer.`,
  empty: "Every answer is empty. Pick or write at least one answer, or send nothing.",
};

// The user's message for the answers. It stands on its own, since pico/fold may later remove the
// ask call it answers.
export const answerMessage = (questions: ReadonlyArray<Question>, answers: ReadonlyArray<Answer>) =>
  questions
    .map(({ question, options }, at) => {
      const heading = questions.length === 1 ? question : `${at + 1}. ${question}`;
      const answer = answers[at] ?? null;
      const picked =
        answer?.pick === undefined
          ? undefined
          : options?.find(({ label }) => label === answer.pick);
      const written = answer?.text?.trim() ?? "";
      const lines: Array<string> = [];
      if (picked !== undefined)
        lines.push(
          `→ ${picked.detail === undefined ? picked.label : `${picked.label}: ${picked.detail}`}`,
        );
      if (written !== "")
        written
          .split("\n")
          .forEach((line, index) =>
            lines.push(index === 0 && picked === undefined ? `→ ${line}` : `  ${line}`),
          );
      return [heading, ...(lines.length === 0 ? ["→ (no answer)"] : lines)].join("\n");
    })
    .join("\n");
