import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type ActionName, Kernel } from "@usepico/kernel-api";
import type { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { closest } from "./closest.ts";
import {
  failedText,
  found,
  imagesBy,
  invalidText,
  renamedText,
  shown,
  shownBy,
  toolRun,
  toolSearch,
  unknownText,
} from "./model-text.ts";
import { isJsonObject } from "./json-object.ts";
import type { Registry, RegisteredTool } from "./registry.ts";
import { search } from "./search.ts";

type ToolCall = (typeof LoopApi.hooks)["tool-call"]["value"]["Type"];
type Answer = NonNullable<ToolCall["result"]>;
type Warn = (warning: string) => Effect.Effect<void>;
export type How = "run" | "resume";

const SearchInput = Schema.Struct({ query: Schema.String });
const RunInput = Schema.Struct({
  name: Schema.String,
  args: Schema.Record(Schema.String, Schema.Json),
});

const searchLimit = 5;

const failed = (text: string): Answer => ({ failed: true, text });

interface ContextValues {
  readonly cwd: string;
  readonly session: SessionId;
  readonly call?: string;
}

export const withContext = (
  tool: RegisteredTool,
  input: Schema.Json,
  values: ContextValues,
): Schema.Json =>
  !isJsonObject(input)
    ? input
    : Object.fromEntries([
        ...Object.entries(input).filter(([field]) => !tool.context.some((each) => each === field)),
        ...tool.context.flatMap((field) => {
          const value = values[field];
          return value === undefined ? [] : [[field, value]];
        }),
      ]);

const read = (tool: RegisteredTool, action: ActionName, output: Schema.Json, warn: Warn) => {
  if (tool.outputField === undefined) return Effect.succeed(shown(output));
  const picked = shownBy(tool.outputField, output);
  return picked === undefined
    ? Effect.as(
        warn(
          `the tool ${tool.tool} of ${action} answered no string field ${tool.outputField}: the model reads its whole output`,
        ),
        shown(output),
      )
    : Effect.succeed(picked);
};

const pictured = (tool: RegisteredTool, action: ActionName, output: Schema.Json, warn: Warn) => {
  const picked =
    tool.imagesField === undefined ? { rest: output } : imagesBy(tool.imagesField, output);
  return picked === undefined
    ? Effect.as(
        warn(
          `the tool ${tool.tool} of ${action} answered no image references in the field ${tool.imagesField}: the model sees no image`,
        ),
        { rest: output },
      )
    : Effect.succeed(picked);
};

const succeeded = (tool: RegisteredTool, action: ActionName, output: Schema.Json, warn: Warn) =>
  Effect.flatMap(pictured(tool, action, output, warn), ({ rest, ...images }) =>
    Effect.map(read(tool, action, rest, warn), (seen) => ({ ...seen, ...images })),
  );

const run = (tool: RegisteredTool, input: Schema.Json, value: ToolCall, warn: Warn, how: How) => {
  const action = how === "run" ? tool.action : tool.resume;
  if (action === undefined) return Effect.succeed<Answer | null>(null);
  return Effect.flatMap(
    Kernel.call(
      action,
      withContext(tool, input, {
        cwd: value.cwd,
        session: value.session,
        call: value.call.id,
      }),
    ),
    (outcome): Effect.Effect<Answer | null> =>
      outcome._tag === "Success"
        ? Effect.map(succeeded(tool, action, outcome.output, warn), (seen) => ({
            failed: false,
            action,
            ...seen,
          }))
        : Effect.succeed({
            ...failed(failedText({ ...tool, action }, outcome.code, outcome.message)),
            action,
          }),
  );
};

const decoded = <A>(schema: Schema.Codec<A, unknown>, tool: string, input: Schema.Json) =>
  Result.mapError(Schema.decodeResult(schema)(input), ({ message }) =>
    failed(invalidText(tool, message)),
  );

export const answer = (registry: Registry, value: ToolCall, warn: Warn, how: How) => {
  const { name, input } = value.call;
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
              ).slice(0, searchLimit),
            ),
          },
    );
  }
  if (name === toolRun.name) {
    const call = decoded(RunInput, name, input);
    if (Result.isFailure(call)) return Effect.succeed(call.failure);
    const tool = named(call.success.name);
    if (tool !== undefined) return run(tool, call.success.args, value, warn, how);
    if (how === "resume") return Effect.succeed(null);
    const known = registry.tools.map(({ tool }) => tool);
    return Effect.succeed(
      renamed(call.success.name) ??
        failed(unknownText(call.success.name, closest(known, call.success.name))),
    );
  }
  const tool = named(name);
  return tool === undefined
    ? Effect.succeed((how === "resume" ? undefined : renamed(name)) ?? null)
    : run(tool, input, value, warn, how);
};
