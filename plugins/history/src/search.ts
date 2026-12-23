import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { matchQuery, spansOf, type Term, termsOf } from "@usepico/fts/words";
import { type Hit, type HistoryApi, searchLimit } from "./api.ts";
import { forgetDeleted, forgetReplaced } from "./forget.ts";
import { searchText } from "./model-text.ts";
import { snippetOf } from "./snippet.ts";
import type { Filter, Message, Store } from "./store.ts";
import { isoAt, millisOf } from "./time.ts";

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

export const search =
  (store: Store, caughtUp: Ref.Ref<boolean>) =>
  (input: typeof HistoryApi.actions.search.input.Type) =>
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
      if (terms.length > 0) yield* forgetDeleted(store);
      const find = store.search(matchQuery(terms), scope, { order, limit, offset });
      let found = terms.length === 0 ? { rows: [], total: 0 } : yield* find;
      const forgetHits = Effect.suspend(() =>
        Effect.map(
          Effect.forEach(new Set(found.rows.map(({ session }) => session)), (session) =>
            forgetReplaced(store, session),
          ),
          (forgot) => forgot.includes(true),
        ),
      );
      while (yield* forgetHits) found = yield* find;
      const { rows, total } = found;
      const matched = rows.map((message) => ({ message, hit: hitOf(message, terms, zone) }));
      const hits = matched.map(({ hit }) => hit);
      return {
        hits,
        more: offset + hits.length < total,
        total,
        text: searchText({
          matched,
          total,
          offset,
          order,
          own: input.session,
          indexing: !(yield* Ref.get(caughtUp)),
          zone,
        }),
      };
    });
