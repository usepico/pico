import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Links } from "../links.ts";
import { Loaded } from "../loaded.ts";
import type { Defined } from "../ui-plugin.ts";

// The target the links hook gives a link when the window has these UI plugins loaded: what a click on it
// opens, or null while no plugin claims it.
export const claimedTarget = (
  plugins: ReadonlyArray<Defined>,
  link: { readonly href: string; readonly base?: string | null },
) =>
  Effect.gen(function* () {
    const run = yield* Links.runner;
    const [claimed] = yield* run(Stream.succeed({ href: link.href, base: link.base ?? null, target: null })).pipe(
      Stream.take(1),
      Stream.runCollect,
    );
    return claimed?.target ?? null;
  }).pipe(
    Effect.provideService(Loaded, {
      changes: Stream.succeed({
        handlers: plugins.flatMap(({ api, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: api.name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }),
      openers: Stream.never,
    }),
  );
