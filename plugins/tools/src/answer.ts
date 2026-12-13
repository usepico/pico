import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Kernel } from "@pico/kernel-api";
import type { LoopApi } from "@pico/plugin-loop/api";
import { closest } from "./closest.ts";
import {
  failedText,
  found,
  invalidText,
  outputText,
  renamedText,
  toolRun,
  toolSearch,
  unknownText,
} from "./model-text.ts";
import type { Registry, RegisteredTool } from "./registry.ts";
import { search } from "./search.ts";

type ToolCall = (typeof LoopApi.hooks)["tool-call"]["value"]["Type"];
type Call = ToolCall["call"];
type Answer = NonNullable<ToolCall["result"]>;

const SearchInput = Schema.Struct({ query: Schema.String });
const RunInput = Schema.Struct({
  name: Schema.String,
  args: Schema.Record(Schema.String, Schema.Json),
});

const failed = (text: string): Answer => ({ failed: true, text });

const run = (tool: RegisteredTool, input: Schema.Json) =>
  Effect.map(Kernel.call(tool.action, input), (outcome): Answer =>
    outcome._tag === "Success"
      ? { failed: false, text: outputText(outcome.output) }
      : failed(failedText(tool, outcome.code, outcome.message)),
  );

const decoded = <A>(schema: Schema.Codec<A, unknown>, tool: string, input: Schema.Json) =>
  Result.mapError(Schema.decodeResult(schema)(input), ({ message }) =>
    failed(invalidText(tool, message)),
  );

export const answer = (registry: Registry, { name, input }: Call) => {
  const named = (tool: string) => registry.tools.find((each) => each.tool === tool);
  const renamed = (tool: string) => {
    const now = registry.renamed.get(tool);
    return now === undefined ? undefined : failed(renamedText(tool, now));
  };
  if (name === toolSearch.name) {
    const query = decoded(SearchInput, name, input);
    return Effect.succeed(
      Result.isFailure(query)
        ? query.failure
        : {
            failed: false,
            text: found(
              search(
                registry.tools.filter(({ mode }) => mode === "deferred"),
                query.success.query,
              ),
            ),
          },
    );
  }
  if (name === toolRun.name) {
    const call = decoded(RunInput, name, input);
    if (Result.isFailure(call)) return Effect.succeed(call.failure);
    const tool = named(call.success.name);
    if (tool !== undefined) return run(tool, call.success.args);
    const known = registry.tools.map(({ tool }) => tool);
    return Effect.succeed(
      renamed(call.success.name) ??
        failed(unknownText(call.success.name, closest(known, call.success.name))),
    );
  }
  const tool = named(name);
  return tool === undefined ? Effect.succeed(renamed(name) ?? null) : run(tool, input);
};
