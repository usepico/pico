import type { ImageRef } from "@usepico/images/api";
import { assistantMessage, callsOf, type Message, type ToolCallId } from "@usepico/models/api";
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
  readonly slot: Array<Message>;
  readonly id: ToolCallId;
  answered: boolean;
}

export const noResultText =
  "no result was recorded for this call, so it may have taken effect. Check before running it again.";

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
  // Every call of a reply gets exactly one result in the request, also when its tool-result is
  // missing from the entries. Only the newest reply has open calls: the next reply closes them.
  let calls: Array<Call> = [];
  let byId = new Map<ToolCallId, Array<Call>>();

  const close = (text: string) => {
    for (const call of calls)
      if (!call.answered) call.slot.push(resultMessage(call.id, true, text, []));
    calls = [];
    byId = new Map();
  };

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
    close(noResultText);
    const slot = [assistantMessage(result)];
    body.push(slot);
    const mine = callsOf(result.content).map(({ id }): Call => ({ slot, id, answered: false }));
    for (const call of mine) replyOf.set(call.id, slot);
    calls = mine;
    for (const call of mine.toReversed()) {
      const same = byId.get(call.id);
      if (same === undefined) byId.set(call.id, [call]);
      else same.push(call);
    }
  };

  // A result goes after its call's reply and that reply's earlier results, so inputs that arrived
  // during the run stay after them. A call of an older reply has its result already.
  const answer = (
    call: ToolCallId,
    failed: boolean,
    text: string,
    images: ReadonlyArray<ImageRef> = [],
  ) => {
    const open = byId.get(call)?.pop();
    const slot = open?.slot ?? (replyOf.has(call) ? undefined : unmatched);
    if (open !== undefined) open.answered = true;
    slot?.push(resultMessage(call, failed, text, images));
  };

  for (const entry of entries) {
    if (isForeign(entry)) continue;
    switch (entry.kind) {
      case "input":
        wait({ seq: entry.seq, message: inputMessage(entry.data) });
        break;
      case "model-result":
        reply(entry.data);
        break;
      case "tool-result": {
        answer(entry.data.call, entry.data.failed, entry.data.text, entry.data.images);
        break;
      }
      case "run-start":
      case "run-end":
        close("interrupted: the run ended");
        break;
      case "resume":
      case "wait-for-user":
      case "model":
        break;
    }
  }
  close(noResultText);
  return [
    ...unmatched,
    ...body.flatMap((slot) => slot ?? []),
    ...waiting.slice(next).map(({ message }) => message),
  ];
};
