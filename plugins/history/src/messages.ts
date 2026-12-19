import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Input, ModelResult } from "@usepico/loop/api";
import type { Entry } from "@usepico/transcript/api";
import type { Message } from "./store.ts";

export const messageKinds = ["input", "model-result"] as const;

const input = Schema.decodeUnknownOption(Input);
const modelResult = Schema.decodeUnknownOption(ModelResult);

const message = (entry: Entry, said: Omit<Message, "seq" | "session" | "at">) =>
  said.text === "" ? [] : [{ seq: entry.seq, session: entry.session, at: entry.at, ...said }];

// What users and the assistant wrote: an input that is not a notice, and the text of a reply.
// Thinking, tool calls, tool results and entries of other kinds say nothing of theirs.
export const messagesOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<Message> =>
  entries.flatMap((entry) => {
    if (entry.kind === "input")
      return Option.match(input(entry.data), {
        onNone: () => [],
        onSome: ({ from, text, notice }) =>
          notice === true ? [] : message(entry, { role: "user", from, text }),
      });
    if (entry.kind === "model-result")
      return Option.match(modelResult(entry.data), {
        onNone: () => [],
        onSome: (result) =>
          result._tag === "Reply"
            ? message(entry, {
                role: "assistant",
                text: result.content
                  .flatMap((part) => (part.type === "text" ? [part.text] : []))
                  .join("\n"),
              })
            : [],
      });
    return [];
  });
