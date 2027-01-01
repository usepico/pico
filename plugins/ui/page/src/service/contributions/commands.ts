import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Query from "effect/ui/Query";
import type * as Scope from "effect/Scope";
import type { UiPlugin } from "@usepico/ui/client";
import type { OpenRequest } from "../layout.ts";

export const readyCommands = (
  plugin: string,
  ui: UiPlugin.AnyDefined,
  hold: Effect.Effect<boolean, never, Scope.Scope>,
  own: Context.Context<UiPlugin.Services | Query.Cache>,
  requests: Queue.Enqueue<OpenRequest>,
): ReadonlyArray<UiPlugin.Ready> =>
  ui.commands.map(({ id, label, run }) => ({
    plugin,
    id,
    label,
    run: Effect.suspend(() => {
      const asked = performance.now();
      return Effect.scoped(
        Effect.flatMap(hold, (held) => (held ? run : Effect.succeed(null))),
      ).pipe(
        Effect.provideContext(own),
        Effect.tapDefect((defect) =>
          Effect.logWarning(`${plugin} could not run "${label}"`, defect),
        ),
        Effect.flatMap((opened) =>
          opened === null ? Effect.void : Queue.offer(requests, { ...opened, caller: null, asked }),
        ),
      );
    }),
  }));
