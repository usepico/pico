import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { type HistoryApi, readLimit, window as windowSize } from "./api.ts";
import { readText, type ReadShown } from "./model-text.ts";
import { filterOf, pruned, shownMessage } from "./search.ts";
import type { Message, Store } from "./store.ts";

type ReadInput = typeof HistoryApi.actions.read.input.Type;

const around = (store: Store, input: ReadInput, seq: NonNullable<ReadInput["around"]>) =>
  Effect.gen(function* () {
    const { after, before, order, limit } = input;
    if (after !== undefined || before !== undefined || order !== undefined || limit !== undefined)
      return yield* ActionFailed.failed("around takes no after, before, order or limit");
    const size = input.window ?? windowSize.default;
    const filter = filterOf(input, yield* Effect.sync(DateTime.zoneMakeLocal));
    const earlier = yield* store.page(input.session, filter, {
      before: seq,
      order: "desc",
      limit: size + 1,
    });
    const later = yield* store.page(input.session, filter, {
      after: seq,
      order: "asc",
      limit: size + 1,
    });
    const messages: ReadonlyArray<Message> = [
      ...earlier.slice(0, size).toReversed(),
      ...(yield* store.at(input.session, seq)),
      ...later.slice(0, size),
    ];
    return { messages, more: earlier.length > size || later.length > size };
  });

const page = (store: Store, input: ReadInput) =>
  Effect.gen(function* () {
    if (input.window !== undefined) return yield* ActionFailed.failed("window goes with around");
    const { after, before } = input;
    const order = input.order ?? (after === undefined && before === undefined ? "desc" : "asc");
    const limit = input.limit ?? readLimit.default;
    const filter = filterOf(input, yield* Effect.sync(DateTime.zoneMakeLocal));
    const rows = yield* store.page(input.session, filter, {
      ...(after === undefined ? {} : { after }),
      ...(before === undefined ? {} : { before }),
      order,
      limit: limit + 1,
    });
    return { messages: rows.slice(0, limit), more: rows.length > limit, order };
  });

export const read = (store: Store) => (input: ReadInput) =>
  Effect.gen(function* () {
    const found = yield* Actions.call(TranscriptApi.actions.session, { session: input.session });
    if (found === null) {
      yield* store.drop(input.session);
      return yield* ActionFailed.failed(`no session has the id ${input.session}`);
    }
    yield* pruned(store, input.session);
    const zone = yield* Effect.sync(DateTime.zoneMakeLocal);
    const seq = input.around;
    const { messages, more, how } = yield* seq === undefined
      ? Effect.map(page(store, input), ({ order, ...read }) => ({
          ...read,
          how: { _tag: "Page", order } satisfies ReadShown,
        }))
      : Effect.map(around(store, input, seq), (read) => ({
          ...read,
          how: { _tag: "Around", around: seq } satisfies ReadShown,
        }));
    const shown = messages.map((message) => ({
      ...shownMessage(message, zone),
      text: message.text,
    }));
    return { messages: shown, more, text: readText(shown, more, how) };
  });
