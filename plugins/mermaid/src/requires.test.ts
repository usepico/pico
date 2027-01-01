import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { completion } from "@usepico/completion";
import { jobs } from "@usepico/jobs";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { loop } from "@usepico/loop";
import { markdownUi } from "@usepico/markdown-ui";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import { scriptedModels } from "@usepico/models/testing";
import { settings } from "@usepico/settings";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import mermaid from "./index.ts";

const standIn = Plugin.define(MermaidUiApi, { setup: () => Effect.succeed({}) });
const ui = Plugin.define(UiApi, { setup: () => Effect.succeed({}) });

const statusWithout = (left: string | undefined) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const models = yield* scriptedModels;
    const named: ReadonlyArray<readonly [string, Enabled["definition"]]> = [
      ["ui", ui],
      ["markdown-ui", markdownUi],
      ["mermaid-ui", standIn],
      ["settings", settings],
      ["transcript", transcript],
      ["models", models.definition],
      ["completion", completion],
      ["loop", loop],
      ["tools", tools],
      ["jobs", jobs],
    ];
    const plugins = [
      mermaid,
      ...named.filter(([name]) => name !== left).map(([, each]) => each),
    ].map((definition) => ({ definition, paths: { data: dir, user: dir, homedir: dir } }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === mermaid)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside the plugins it uses", () =>
  Effect.gen(function* () {
    expect(yield* statusWithout(undefined)).toStrictEqual({ _tag: "On" });
  }),
);

it.effect.each([
  ["mermaid-ui", "pico/mermaid-ui"],
  ["markdown-ui", "pico/markdown-ui"],
  ["completion", "pico/completion"],
  ["models", "pico/models"],
  ["settings", "pico/settings"],
])("is off without %s, with the plugin named as the reason", ([name, api]) =>
  Effect.gen(function* () {
    expect(yield* statusWithout(name)).toMatchObject({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: expect.arrayContaining([api]) },
    });
  }),
);
