import type { Message, ToolCallId } from "@usepico/models/api";
import type { Seq } from "@usepico/transcript/api";
import type { Input, LoopEntry, ModelResult } from "./entry.ts";
import { callsOf, fold, type Folded, nothingFolded } from "./fold.ts";

interface Said {
  readonly seq: Seq;
  readonly message: Message;
}

interface Placed {
  readonly at: number;
  readonly said: Said;
}

const spoken = ({ from, text, notice }: typeof Input.Type) =>
  notice ? `[from ${from}]\n${text}` : text;

const resultMessage = (call: ToolCallId, failed: boolean, text: string): Message => ({
  role: "result",
  call,
  failed,
  parts: [{ type: "text", text }],
});

export const messagesOf = (entries: ReadonlyArray<LoopEntry>): ReadonlyArray<Message> => {
  const unmatched: Array<Message> = [];
  const body: Array<Array<Message> | undefined> = [];
  let placed: Array<Placed> = [];
  let placedMax = -1;
  let unseen: Array<Said> = [];
  const replyOf = new Map<ToolCallId, Array<Message>>();

  const place = (said: Said) => {
    placed.push({ at: body.length, said });
    placedMax = Math.max(placedMax, said.seq);
    body.push([said.message]);
  };

  const reply = (result: ModelResult) => {
    if (result._tag === "Error") return;
    const back: Array<Said> = [];
    if (placedMax > result.seen) {
      const stay = placed.filter(({ said }) => said.seq <= result.seen);
      for (const { at, said } of placed)
        if (said.seq > result.seen) {
          body[at] = undefined;
          back.push(said);
        }
      placed = stay;
      placedMax = stay.reduce((max, { said }) => Math.max(max, said.seq), -1);
    }
    for (const said of unseen) {
      if (said.seq > result.seen) back.push(said);
      else place(said);
    }
    unseen = back;
    const slot: Array<Message> = [
      {
        role: "assistant",
        model: result.model,
        parts: result.content,
        ...(result.native === undefined ? {} : { native: result.native }),
      },
    ];
    body.push(slot);
    for (const { id } of callsOf(result.content)) replyOf.set(id, slot);
  };

  // A result goes after its call's reply and that reply's earlier results, so inputs that arrived
  // during the run stay after them.
  const answer = (call: ToolCallId, failed: boolean, text: string) =>
    (replyOf.get(call) ?? unmatched).push(resultMessage(call, failed, text));

  // Calls left without a tool-result are answered in the request only, so the model reads why.
  const interrupted = (folded: Folded, text: string) => {
    for (const { id } of folded.run?.unanswered ?? []) answer(id, true, text);
  };

  let folded = nothingFolded;
  for (const entry of entries) {
    switch (entry.kind) {
      case "input":
        unseen.push({
          seq: entry.seq,
          message: { role: "user", parts: [{ type: "text", text: spoken(entry.data) }] },
        });
        break;
      case "model-result":
        reply(entry.data);
        break;
      case "tool-result":
        answer(entry.data.call, entry.data.failed, entry.data.text);
        break;
      case "resume":
        interrupted(folded, "interrupted: pico restarted while this ran");
        break;
      case "run-end":
        interrupted(folded, "interrupted: the run ended");
        break;
      case "model":
      case "run-start":
        break;
    }
    folded = fold(folded, entry);
  }
  return [
    ...unmatched,
    ...body.flatMap((slot) => slot ?? []),
    ...unseen.map(({ message }) => message),
  ];
};
