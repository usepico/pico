import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Hooks, Plugin, PluginName } from "@usepico/kernel-api";
import { isForeign, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { MentionsApi } from "./api.ts";
import { expandedText, keyOf, ownerOf } from "./expand.ts";
import { type Mention, parseMentions } from "./marker.ts";

const cap = Duration.seconds(5);
const ownerName = (type: string) => Schema.decodeSync(PluginName)(ownerOf(type));

type InputEntry = Extract<LoopEntry, { readonly kind: "input" }>;

const isInput = (entry: LoopEntry): entry is InputEntry =>
  !isForeign(entry) && entry.kind === "input";

const mentionsOf = (entries: ReadonlyArray<LoopEntry>) => {
  const found = new Map<number, ReadonlyArray<Mention>>();
  entries.forEach((entry, at) => {
    if (!isInput(entry) || entry.data.notice || !entry.data.text.includes("](mention:")) return;
    const mentions = parseMentions(entry.data.text);
    if (mentions.length > 0) found.set(at, mentions);
  });
  return found;
};

export const mentions = Plugin.define(MentionsApi, {
  setup: () =>
    Effect.gen(function* () {
      const warned = new Set<string>();
      const answersOf = (owner: PluginName, wanted: ReadonlyArray<Mention>) =>
        Hooks.run(
          MentionsApi.hooks.expand,
          wanted.map(({ type, id }) => ({ type, id, text: null })),
          { plugins: [owner] },
        ).pipe(
          Effect.timeoutOption(cap),
          Effect.flatMap((items) => {
            if (Option.isSome(items)) {
              warned.delete(owner);
              return Effect.succeed(items.value);
            }
            if (warned.has(owner)) return Effect.succeed([]);
            warned.add(owner);
            return Effect.as(
              Effect.logWarning(
                `the mentions of ${owner} stay as written: its ${MentionsApi.hooks.expand.name} handlers did not return within ${Duration.format(cap)}`,
              ),
              [],
            );
          }),
        );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const found = mentionsOf(request.entries);
            if (found.size === 0) return request;
            const byOwner = new Map<PluginName, Map<string, Mention>>();
            for (const list of found.values())
              for (const mention of list) {
                const owner = ownerName(mention.type);
                if (!request.plugins.includes(owner)) continue;
                const wanted = byOwner.get(owner) ?? new Map<string, Mention>();
                wanted.set(keyOf(mention.type, mention.id), mention);
                byOwner.set(owner, wanted);
              }
            const answers = new Map<string, string>();
            const asked = yield* Effect.forEach(
              byOwner,
              ([owner, wanted]) => answersOf(owner, [...wanted.values()]),
              { concurrency: "unbounded" },
            );
            [...byOwner.values()].forEach((wanted, at) => {
              for (const { type, id, text } of asked[at] ?? [])
                if (text !== null && wanted.has(keyOf(type, id)))
                  answers.set(keyOf(type, id), text);
            });
            if (answers.size === 0) return request;
            return {
              ...request,
              entries: request.entries.map((entry, at) => {
                const list = found.get(at);
                return isInput(entry) && list !== undefined
                  ? {
                      ...entry,
                      data: { ...entry.data, text: expandedText(entry.data.text, list, answers) },
                    }
                  : entry;
              }),
            };
          }),
        { stage: "filter" },
      );
    }),
});

export default mentions;
