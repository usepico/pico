// Runs pico/mentions on a real kernel with the real pico/transcript, pico/models, pico/pi-providers, pico/loop,
// pico/tools, pico/files-tools and pico/skills, whose model requests a fetch double of Anthropic's
// endpoint answers, beside the plugins a test brings.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { filesTools } from "@usepico/files-tools";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPiProviders, fakeAnthropic, said } from "@usepico/pi-providers/testing";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { mentions } from "../src/index.ts";

export { tempDir, warningsInto } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const inputId = (n: number) => InputId.make(`01KDVDNAZ9GMVY4WD7SY5WW${String(n).padStart(3, "0")}`);

type Definition = Kernel.Enabled["definition"];

export interface KernelPaths {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

// The text of each user message of a request body, tool results left out.
export const userTexts = (body: unknown) =>
  listOf(fieldOf(body, "messages"))
    .filter((message) => fieldOf(message, "role") === "user")
    .map((message) => {
      const content = fieldOf(message, "content");
      return typeof content === "string"
        ? content
        : listOf(content)
            .map((block) => fieldOf(block, "text"))
            .filter((text) => typeof text === "string")
            .join("");
    });

export const createSession = (cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });

// Sends the nth input and waits until the nth run ends; n counts from 1.
export const say = (n: number, text: string) =>
  Effect.andThen(
    Actions.call(LoopApi.actions.send, { session: S1, id: inputId(n), text }),
    until(S1, runEnds(n)),
  );

export const storedInputs = Effect.map(readAll(S1), (entries) =>
  entries.flatMap((entry) =>
    entry.kind === "input" ? [(entry.data as { readonly text: string }).text] : [],
  ),
);

export const rendered = Effect.map(
  Actions.call(LoopApi.actions.render, { session: S1 }),
  (answer) =>
    "messages" in answer
      ? answer.messages.flatMap((message) =>
          message.role === "user"
            ? [message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")]
            : [],
        )
      : [],
);

export const withKernel = <A>(
  { data, user, homedir }: KernelPaths,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
  options: { readonly mentions?: boolean } = {},
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(() => [said("好")]);
    const pi = yield* anthropicPiProviders(fake, data);
    const result = yield* boot(
      [
        ["transcript", transcript],
        ["images", images],
        ["models", models],
        ...pi.mounts,
        ["loop", loop],
        ["tools", tools],
        ...((options.mentions ?? true) ? ([["mentions", mentions]] as const) : []),
        ["files-tools", filesTools],
        ["skills", skills],
        ...plugins.map((definition, at) => [`plugin-${at}`, definition] as const),
      ],
      script,
      { dir: data, user, homedir },
    );
    return { result, bodies: fake.bodies };
  });

export { Action, Hooks, Plugin };

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const removeFile = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(path);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
