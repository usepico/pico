import type { ImageRef } from "@usepico/images/api";
import {
  assistantMessage,
  callsOf,
  type Message,
  type ReplyPart,
  type ToolCallId,
} from "@usepico/models/api";
import type { Seq } from "@usepico/transcript/api";
import { type Input, isForeign, type LoopEntry, type ModelResult } from "../entry.ts";

interface Said {
  readonly seq: Seq;
  readonly message: Message;
}

interface Placed {
  readonly at: number;
  readonly said: Said;
}

interface Call {
  readonly id: ToolCallId;
  answered: boolean;
}

interface Unanswered {
  readonly calls: ReadonlyArray<Call>;
  // A tool-result answers the first unanswered call with its id, which is the last of its list.
  readonly byId: Map<ToolCallId, Array<Call>>;
}

const unanswered = (parts: ReadonlyArray<ReplyPart>): Unanswered => {
  const calls = callsOf(parts).map(({ id }): Call => ({ id, answered: false }));
  const byId = new Map<ToolCallId, Array<Call>>();
  for (const call of calls.toReversed()) {
    const same = byId.get(call.id);
    if (same === undefined) byId.set(call.id, [call]);
    else same.push(call);
  }
  return { calls, byId };
};

const imageParts = (images: ReadonlyArray<ImageRef>) =>
  images.map((image) => ({ type: "image" as const, ...image }));

const inputMessage = ({ from, text, images = [], notice }: typeof Input.Type): Message => {
  const spoken = notice ? `[from ${from}]\n${text}` : text;
  return {
    role: "user",
    parts: [
      ...(spoken === "" && images.length > 0 ? [] : [{ type: "text" as const, text: spoken }]),
      ...imageParts(images),
    ],
  };
};

const resultMessage = (
  call: ToolCallId,
  failed: boolean,
  text: string,
  images: ReadonlyArray<ImageRef>,
): Message => ({
  role: "result",
  call,
  failed,
  parts: [{ type: "text", text }, ...imageParts(images)],
});

const ascending = (said: ReadonlyArray<Said>) =>
  said.every((each, at) => (said[at - 1]?.seq ?? each.seq) <= each.seq);

export const messagesOf = (entries: ReadonlyArray<LoopEntry>): ReadonlyArray<Message> => {
  const unmatched: Array<Message> = [];
  const body: Array<Array<Message> | undefined> = [];
  let placed: Array<Placed> = [];
  let placedMax = -1;
  // The inputs after the last reply are waiting.slice(next). While their seqs never decrease, a
  // reply places a prefix of them, so a transcript places each input once.
  let waiting: Array<Said> = [];
  let next = 0;
  let waitingAscending = true;
  const replyOf = new Map<ToolCallId, Array<Message>>();
  let run: Unanswered | undefined;

  const place = (said: Said) => {
    placed.push({ at: body.length, said });
    placedMax = Math.max(placedMax, said.seq);
    body.push([said.message]);
  };

  const wait = (said: Said) => {
    if (next === waiting.length) {
      waiting = [];
      next = 0;
      waitingAscending = true;
    } else if ((waiting.at(-1)?.seq ?? said.seq) > said.seq) waitingAscending = false;
    waiting.push(said);
  };

  const reply = (result: ModelResult) => {
    if (result._tag === "Error") return;
    if (placedMax > result.seen) {
      const back: Array<Said> = [];
      const stay = placed.filter(({ said }) => said.seq <= result.seen);
      for (const { at, said } of placed)
        if (said.seq > result.seen) {
          body[at] = undefined;
          back.push(said);
        }
      placed = stay;
      placedMax = stay.reduce((max, { said }) => Math.max(max, said.seq), -1);
      waiting = [...back, ...waiting.slice(next)];
      next = 0;
      waitingAscending = ascending(waiting);
    }
    if (waitingAscending) {
      for (
        let said = waiting[next];
        said !== undefined && said.seq <= result.seen;
        said = waiting[++next]
      )
        place(said);
    } else {
      const later: Array<Said> = [];
      for (const said of waiting.slice(next)) {
        if (said.seq > result.seen) later.push(said);
        else place(said);
      }
      waiting = later;
      next = 0;
      waitingAscending = ascending(later);
    }
    const slot = [assistantMessage(result)];
    body.push(slot);
    for (const { id } of callsOf(result.content)) replyOf.set(id, slot);
  };

  // A result goes after its call's reply and that reply's earlier results, so inputs that arrived
  // during the run stay after them.
  const answer = (
    call: ToolCallId,
    failed: boolean,
    text: string,
    images: ReadonlyArray<ImageRef> = [],
  ) => (replyOf.get(call) ?? unmatched).push(resultMessage(call, failed, text, images));

  // Calls left without a tool-result are answered in the request only, so the model reads why.
  const interrupted = (open: Unanswered, text: string) => {
    for (const { id, answered } of open.calls) if (!answered) answer(id, true, text);
  };

  for (const entry of entries) {
    if (isForeign(entry)) continue;
    switch (entry.kind) {
      case "input":
        wait({ seq: entry.seq, message: inputMessage(entry.data) });
        break;
      case "model-result":
        reply(entry.data);
        if (run !== undefined && entry.data._tag === "Reply") run = unanswered(entry.data.content);
        break;
      case "tool-result": {
        answer(entry.data.call, entry.data.failed, entry.data.text, entry.data.images);
        const call = run?.byId.get(entry.data.call)?.pop();
        if (call !== undefined) call.answered = true;
        break;
      }
      case "run-start":
        if (run !== undefined) interrupted(run, "interrupted: the run ended");
        run = unanswered([]);
        break;
      case "resume":
        if (run !== undefined) {
          interrupted(run, "interrupted: pico restarted while this ran");
          run = unanswered([]);
        }
        break;
      case "run-end":
        if (run !== undefined) interrupted(run, "interrupted: the run ended");
        run = undefined;
        break;
      case "model":
        break;
    }
  }
  return [
    ...unmatched,
    ...body.flatMap((slot) => slot ?? []),
    ...waiting.slice(next).map(({ message }) => message),
  ];
};
