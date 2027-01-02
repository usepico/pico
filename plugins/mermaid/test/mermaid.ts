// Runs pico/mermaid on a real kernel with the real pico/transcript, pico/loop, pico/completion and
// pico/settings, and pico/models scripted, beside a test plugin that calls their actions.
import * as Effect from "effect/Effect";
import { completion } from "@usepico/completion";
import { jobs } from "@usepico/jobs";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions, type Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { markdownUi } from "@usepico/markdown-ui";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import type { ModelRef } from "@usepico/models/api";
import { fable, scriptedModels } from "@usepico/models/testing";
import { sessions } from "@usepico/sessions";
import { seedSettings, settingsMount } from "@usepico/settings/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";
import { mermaid } from "../src/index.ts";

export { readAll, runEnds, until } from "@usepico/loop/testing";
export { answer, fable, nextRequest, reply, scriptedModels, text } from "@usepico/models/testing";

export const R1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

// test-ui is the pico/ui plugin and requires every mounted plugin, so markdown-ui cannot require it back.
export const parsing: typeof markdownUi = { ...markdownUi, requires: [] };

const standIn = Plugin.define(MermaidUiApi, { setup: () => Effect.succeed({}) });

type Models = Effect.Success<typeof scriptedModels>;
type Mounted = readonly [string, Parameters<typeof withKernel>[0][number][1]];

export interface Options {
  readonly sessions?: typeof sessions | undefined;
  readonly completion?: typeof completion;
  readonly markdown?: typeof markdownUi;
  readonly without?: ReadonlyArray<"completion" | "settings">;
  readonly model?: ModelRef;
  readonly dir?: string;
  readonly more?: () => Effect.Effect<void, never, Hooks>;
}

// Runs script on a kernel with pico/mermaid and the plugins it uses, and pico/sessions unless options
// leaves it out with `sessions: undefined`.
export const asMermaid = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const dir = options.dir ?? (yield* tempDir);
    if (options.model !== undefined)
      yield* seedSettings(`${dir}/settings`, { "pico/mermaid/model": options.model });
    const without = options.without ?? [];
    const plugins: ReadonlyArray<Mounted> = [
      ...(without.includes("settings") ? [] : [settingsMount]),
      ["transcript", transcript],
      ["models", models.definition],
      ...(without.includes("completion")
        ? []
        : [["completion", options.completion ?? completion] as const]),
      ["loop", loop],
      ["tools", tools],
      ["jobs", jobs],
      ...("sessions" in options
        ? options.sessions === undefined
          ? []
          : [["sessions", options.sessions] as const]
        : [["sessions", sessions] as const]),
      ["markdown-ui", options.markdown ?? parsing],
      ["mermaid-ui", standIn],
      ["mermaid", mermaid],
    ];
    return yield* withKernel(plugins, script, {
      dir,
      ...(options.more === undefined ? {} : { handlers: options.more() }),
    });
  });

export const start = (said = "draw it") =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: R1, cwd: "/tmp/w", model: fable });
    yield* Actions.call(LoopApi.actions.send, { session: R1, id: I1, text: said });
  });

export const storedReplies = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap(({ kind, data }) => {
    if (kind !== "model-result") return [];
    const content = (data as { readonly content: ReadonlyArray<{ readonly text?: string }> })
      .content;
    return [content.map((part) => part.text ?? "").join("\n")];
  });

export const completionsIn = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "completion").map(({ data }) => data);

export const blocksOf = (text: string) => Actions.call(MarkdownUiApi.actions.parse, { text });
