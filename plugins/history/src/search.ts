import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { type Hit, type HistoryApi, searchLimit } from "./api.ts";
import { searchText } from "./model-text.ts";
import { snippetOf } from "./snippet.ts";
import type { Filter, Message, Store } from "./store.ts";
import { isoAt, millisOf } from "./time.ts";
import { matchQuery, spansOf, type Term, termsOf } from "./words.ts";

type FilterInput = Omit<Filter, "since" | "until"> & {
  readonly since?: string;
  readonly until?: string;
};

export const filterOf = (
  { role, from, since, until }: FilterInput,
  zone: DateTime.TimeZone,
): Filter => {
  const start = since === undefined ? undefined : millisOf(since, zone);
  const end = until === undefined ? undefined : millisOf(until, zone);
  return {
    ...(role === undefined ? {} : { role }),
    ...(from === undefined ? {} : { from }),
    ...(start === undefined ? {} : { since: start }),
    ...(end === undefined ? {} : { until: end }),
  };
};

export const shownMessage = ({ seq, at, role, from }: Message, zone: DateTime.TimeZone) => ({
  seq,
  at: isoAt(at, zone),
  role,
  ...(from === undefined ? {} : { from }),
});

const hitOf = (message: Message, terms: ReadonlyArray<Term>, zone: DateTime.TimeZone): Hit => ({
  session: message.session,
  ...shownMessage(message, zone),
  ...snippetOf(message.text, spansOf(message.text, terms)),
});

// Sessions pico/transcript no longer has; their messages leave the index.
const gone = (store: Store, sessions: ReadonlyArray<SessionId>) =>
  Effect.filter(new Set(sessions), (session) =>
    Effect.map(Actions.call(TranscriptApi.actions.session, { session }), (found) => found === null),
  ).pipe(Effect.tap((dropped) => Effect.forEach(dropped, store.drop)));

export const search = (store: Store) => (input: typeof HistoryApi.actions.search.input.Type) =>
  Effect.gen(function* () {
    const zone = yield* Effect.sync(DateTime.zoneMakeLocal);
    const terms = termsOf(input.query);
    const order = input.order ?? "relevance";
    const limit = input.limit ?? searchLimit.default;
    const offset = input.offset ?? 0;
    const scope = {
      ...filterOf(input, zone),
      ...(input.sessions === undefined ? {} : { sessions: input.sessions }),
      ...(input.exceptSessions === undefined ? {} : { exceptSessions: input.exceptSessions }),
    };
    const find = store.search(matchQuery(terms), scope, { order, limit, offset });
    let found = terms.length === 0 ? { rows: [], total: 0 } : yield* find;
    while (
      (yield* gone(
        store,
        found.rows.map(({ session }) => session),
      )).length > 0
    )
      found = yield* find;
    const { rows, total } = found;
    const hits = rows.map((message) => hitOf(message, terms, zone));
    return {
      hits,
      more: offset + hits.length < total,
      text: searchText({ hits, total, offset, order, own: input.session }),
    };
  });
