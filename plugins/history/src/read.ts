import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { type HistoryApi, readLimit, window as windowSize } from "./api.ts";
import { readText, type ReadShown } from "./model-text.ts";
import { forgetReplaced } from "./forget.ts";
import { filterOf, shownMessage } from "./search.ts";
import type { Filter, Message, Store } from "./store.ts";

type ReadInput = Omit<typeof HistoryApi.actions.read.input.Type, "session"> & {
  readonly session: SessionId;
};

const isSessionId = Schema.is(SessionId);

const around = (
  store: Store,
  input: ReadInput,
  filter: Filter,
  seq: NonNullable<ReadInput["around"]>,
) =>
  Effect.gen(function* () {
    const { after, before, order, limit } = input;
    if (after !== undefined || before !== undefined || order !== undefined || limit !== undefined)
      return yield* ActionFailed.failed("around takes no after, before, order or limit");
    const size = input.window ?? windowSize.default;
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

const page = (store: Store, input: ReadInput, filter: Filter) =>
  Effect.gen(function* () {
    if (input.window !== undefined) return yield* ActionFailed.failed("window goes with around");
    const { after, before } = input;
    const order = input.order ?? (after === undefined && before === undefined ? "desc" : "asc");
    const limit = input.limit ?? readLimit.default;
    const rows = yield* store.page(input.session, filter, {
      ...(after === undefined ? {} : { after }),
      ...(before === undefined ? {} : { before }),
      order,
      limit: limit + 1,
    });
    return { messages: rows.slice(0, limit), more: rows.length > limit, order };
  });

export const read =
  (store: Store, caughtUp: Ref.Ref<boolean>) =>
  ({ session, ...rest }: typeof HistoryApi.actions.read.input.Type) =>
    Effect.gen(function* () {
      if (!isSessionId(session))
        return yield* ActionFailed.failed(`no session has the id ${session}`);
      const input: ReadInput = { ...rest, session };
      yield* forgetReplaced(store, session);
      const found = yield* Actions.call(TranscriptApi.actions.session, { session });
      if (found === null) return yield* ActionFailed.failed(`no session has the id ${session}`);
      const zone = yield* Effect.sync(DateTime.zoneMakeLocal);
      const filter = filterOf(input, zone);
      const seq = input.around;
      const { messages, more, how } = yield* seq === undefined
        ? Effect.map(page(store, input, filter), ({ order, ...read }) => ({
            ...read,
            how: { _tag: "Page", order } satisfies ReadShown,
          }))
        : Effect.map(around(store, input, filter, seq), (read) => ({
            ...read,
            how: { _tag: "Around", around: seq } satisfies ReadShown,
          }));
      const shown = messages.map((message) => ({
        ...shownMessage(message, zone),
        text: message.text,
      }));
      const indexing = !(yield* Ref.get(caughtUp));
      return { messages: shown, more, text: readText(messages, more, how, indexing, zone) };
    });
