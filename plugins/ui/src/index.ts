import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { defaults, merge, type Row, type ThemeTable } from "@usepico/ui-api";
import { type Fill, UiApi } from "./api.ts";

type TokenDefault = (typeof UiApi.hooks.tokens.value.Type)[number];
type Open = typeof UiApi.actions.opens.output.Type;

const backlog = 16;

const withDefault = (table: ThemeTable, token: TokenDefault): ThemeTable => ({
  light: { ...table.light, colors: { [token.name]: token.light, ...table.light.colors } },
  dark: { ...table.dark, colors: { [token.name]: token.dark, ...table.dark.colors } },
});

const rowsOf = (slot: string, fills: ReadonlyArray<Fill>): ReadonlyArray<Row> => {
  const kept = new Map<string, Fill>();
  for (const fill of fills) if (fill.slot === slot && !kept.has(fill.key)) kept.set(fill.key, fill);
  const width = String(kept.size).length;
  return [...kept.values()].map((fill, at) => ({
    key: fill.key,
    order: String(at).padStart(width, "0"),
    node: { t: "Subscribe", p: fill.call },
  }));
};

export const ui = Plugin.define(UiApi, {
  setup: () =>
    Effect.gen(function* () {
      const subscribers = yield* Ref.make<ReadonlySet<Queue.Queue<Open, ActionFailed>>>(new Set());
      const subscribed = Effect.acquireRelease(
        Effect.tap(Queue.dropping<Open, ActionFailed>(backlog), (queue) =>
          Ref.update(subscribers, (queues) => new Set([...queues, queue])),
        ),
        (queue) =>
          Effect.andThen(
            Ref.update(
              subscribers,
              (queues) => new Set([...queues].filter((other) => other !== queue)),
            ),
            Queue.shutdown(queue),
          ),
      );
      return {
        list: { run: () => Hooks.run(UiApi.hooks.views, []) },
        theme: {
          run: () =>
            Effect.gen(function* () {
              const tokens = yield* Hooks.run(UiApi.hooks.tokens, []);
              const themes = yield* Hooks.run(UiApi.hooks.themes, []);
              return themes.reduce(merge, tokens.reduce(withDefault, defaults));
            }),
        },
        slot: {
          run: ({ slot }) =>
            Effect.map(Hooks.run(UiApi.hooks.fills, []), (fills) =>
              Stream.concat(
                Stream.succeed({ _tag: "Snapshot" as const, rows: rowsOf(slot, fills) }),
                Stream.never,
              ),
            ),
        },
        open: {
          run: ({ call }) =>
            Effect.gen(function* () {
              const views = yield* Hooks.run(UiApi.hooks.views, []);
              if (!views.some((view) => view.call.action === call.action))
                return yield* ActionFailed.failed(
                  `no view in pico/ui/list calls ${call.action}; pico/ui/open opens only a view pico/ui/list answers`,
                );
              const open = { id: crypto.randomUUID(), call };
              const offered = yield* Effect.forEach(yield* Ref.get(subscribers), (queue) =>
                Effect.tap(Queue.offer(queue, open), (took) =>
                  took
                    ? Effect.void
                    : Queue.fail(
                        queue,
                        ActionFailed.failed(
                          `pico/ui/opens had ${backlog} opens waiting unread when another came, so pico/ui ended it; subscribe again`,
                        ),
                      ),
                ),
              );
              return { reached: offered.filter(Boolean).length };
            }),
        },
        opens: { run: () => Effect.map(subscribed, Stream.fromQueue) },
      };
    }),
});

export default ui;
