import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { askText } from "./text.ts";

export const askKind = "pico/ask/ask";

export const Option = Schema.Struct({
  label: Schema.String.annotate({ description: askText.label }),
  detail: Schema.optionalKey(Schema.String.annotate({ description: askText.detail })),
});
export type Option = typeof Option.Type;

export const Question = Schema.Struct({
  question: Schema.String.annotate({ description: askText.question }),
  options: Schema.optionalKey(Schema.Array(Option).annotate({ description: askText.options })),
});
export type Question = typeof Question.Type;

export const Answer = Schema.NullOr(
  Schema.Struct({
    pick: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
  }),
);
export type Answer = typeof Answer.Type;

export const OpenAsk = Schema.Struct({ seq: Seq, questions: Schema.Array(Question) });
export type OpenAsk = typeof OpenAsk.Type;

// What pico/ask/ask stores in the session, under the key <tool call id>:<n>.
export const AskData = Schema.Struct({
  questions: Schema.Array(Question),
  replaced: Schema.Boolean,
});

export const refusalReasons = ["answered", "replaced", "moved-on", "rewound"] as const;

const Sent = Schema.TaggedStruct("Sent", { seq: Seq });
const Refused = Schema.TaggedStruct("Refused", {
  reason: Schema.Literals(refusalReasons),
  message: Schema.String,
});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const AskApi = Plugin.api("pico/ask", {
  actions: {
    ask: Action.define({
      description: askText.description,
      input: Schema.Struct({
        questions: Schema.Array(Question).annotate({ description: askText.questions }),
        session: SessionId,
        call: Schema.optionalKey(Schema.String),
      }),
      output: Schema.String,
    }),
    answer: Action.define({
      description: askText.answerDescription,
      input: Schema.Struct({
        session: SessionId,
        ask: Seq.annotate({ description: askText.askSeq }),
        answers: Schema.Array(Answer).annotate({ description: askText.answers }),
      }),
      output: Schema.Union([Sent, Refused, NoSession]),
    }),
  },
});

export const panelType = "pico/ask/card";
