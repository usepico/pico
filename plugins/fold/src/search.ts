import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { matchQuery, termsOf } from "@usepico/fts/words";
import { localTime } from "@usepico/time-text";
import { type FoldApi, type Hit, searchLimit } from "./api.ts";
import { forgetReplaced } from "./forget.ts";
import { lineOf } from "./notice.ts";
import type { Found, Store } from "./store.ts";

const hitOf = (found: Found): Hit => ({
  key: found.key,
  version: found.id,
  session: found.session,
  at: DateTime.formatIso(DateTime.makeUnsafe(found.at)),
  summary: found.summary,
  body: found.has_body === 1,
});

const searchText = (lines: ReadonlyArray<string>, total: number, offset: number) => {
  if (total === 0) return "No ledger entry matches.";
  if (lines.length === 0) return `No match after the first ${offset}; there are ${total}.`;
  const next = offset + lines.length;
  const first = [
    `Matches ${offset + 1}-${next} of ${total}, best first.`,
    ...(next < total ? [`offset: ${next} shows the next ones.`] : []),
    "ledger_read {version} shows a version with its body.",
  ].join(" ");
  return `${first}\n\n${lines.join("\n")}`;
};

export const search =
  (store: Store) =>
  ({
    session,
    query,
    limit = searchLimit.default,
    offset = 0,
  }: typeof FoldApi.actions.search.input.Type) =>
    Effect.gen(function* () {
      const terms = termsOf(query);
      const match = matchQuery(terms);
      if (terms.length > 0)
        yield* Effect.forEach(yield* store.matched(match), (each) => forgetReplaced(store, each), {
          discard: true,
        });
      const { rows, total } =
        terms.length === 0 ? { rows: [], total: 0 } : yield* store.search(match, { limit, offset });
      const zone = yield* Effect.sync(DateTime.zoneMakeLocal);
      const lines = rows.map((found) =>
        lineOf(
          { key: found.key, id: found.id, summary: found.summary, body: found.has_body === 1 },
          found.session === session
            ? localTime(found.at, zone)
            : `session ${found.session}, ${localTime(found.at, zone)}`,
        ),
      );
      const hits = rows.map(hitOf);
      return {
        hits,
        more: offset + hits.length < total,
        total,
        text: searchText(lines, total, offset),
      };
    });
