import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { ActionFailed, Kernel } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { withContext } from "./answer.ts";
import { closest } from "./closest.ts";
import { renamedToolText, runFailedText, unknownText } from "./model-text.ts";
import type { Registry } from "./registry.ts";
import { search } from "./search.ts";

interface Where {
  readonly session: SessionId;
  readonly cwd: string;
}

export const runByName = (registry: Registry, name: string, input: Schema.Json, where: Where) => {
  const tool = registry.tools.find((each) => each.tool === name);
  if (tool === undefined) {
    const now = registry.renamed.get(name);
    const known = registry.tools.map((each) => each.tool);
    return Effect.fail(
      ActionFailed.failed(
        now === undefined ? unknownText(name, closest(known, name)) : renamedToolText(name, now),
      ),
    );
  }
  return Effect.flatMap(Kernel.call(tool.action, withContext(tool, input, where)), (outcome) =>
    outcome._tag === "Success"
      ? Effect.succeed(outcome.output)
      : Effect.fail(ActionFailed.failed(runFailedText(tool, outcome.code, outcome.message))),
  );
};

export const searchAll = (registry: Registry, query: string) =>
  search(registry.tools, query).map(({ tool, description, input }) => ({
    name: tool,
    description,
    input,
  }));
