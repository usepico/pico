import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { ConversationUi, ToolEntry } from "../../api.ts";

export class ToolViewList extends Query.StreamService<ToolViewList>()(
  "pico/conversation-ui/Tools",
  {
    args: {},
    success: Schema.Array(ToolEntry),
    error: Schema.Never,
  },
) {}

const winners = (entries: ReadonlyArray<ToolEntry>) => {
  const all = new Map<string, Array<ToolEntry["type"]>>();
  for (const { tool, type } of entries) all.set(tool, [...(all.get(tool) ?? []), type]);
  const shown: Array<ToolEntry> = [];
  const conflicts: Array<string> = [];
  for (const [tool, types] of all) {
    const type = types.at(-1);
    if (type === undefined) continue;
    shown.push({ tool, type });
    if (types.length > 1)
      conflicts.push(
        `the tool ${tool} has the views ${types.join(" and ")}; ${type}, the later one, shows`,
      );
  }
  return { shown, conflicts };
};

export const toolViewList = ToolViewList.toLayer(
  Effect.map(
    ConversationUi.hooks.tools.runner,
    (run) => () =>
      Stream.suspend(() => {
        let warned = new Set<string>();
        return run(Stream.succeed<ReadonlyArray<ToolEntry>>([])).pipe(
          Stream.mapEffect((entries) => {
            const { shown, conflicts } = winners(entries);
            const fresh = conflicts.filter((message) => !warned.has(message));
            warned = new Set(conflicts);
            return Effect.as(
              Effect.forEach(fresh, (message) => Effect.logWarning(message)),
              shown,
            );
          }),
        );
      }),
  ),
);
