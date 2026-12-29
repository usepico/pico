// A plugin that registers readers with pico/files-tools/readers, whose answers the test scripts.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Mounted } from "@usepico/kernel/testing";
import {
  Action,
  type ActionFailed,
  ActionName,
  type Actions,
  Hooks,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { FilesToolsApi, type Reader, ReaderInput } from "@usepico/files-tools/api";
import { ToolsApi } from "@usepico/tools/api";
import { readAny, writeText } from "./files-tools.ts";

export const timeout = Duration.seconds(3);

const read = Action.define({
  description: "Read for a test.",
  timeout,
  input: ReaderInput,
  output: Schema.Json,
});

const slow = Action.define({
  description: "Read for a test, for as long as a reader may.",
  timeout: Duration.minutes(1),
  input: ReaderInput,
  output: Schema.Json,
});

const ReadersApi = Plugin.api("acme/readers", {
  actions: { chain: read, demo: read, pdf: read, slow, web: read },
});

export const readersPlugin = ReadersApi.name;

type Key = keyof typeof ReadersApi.actions;

export interface TestReader {
  readonly key: Key;
  readonly reads: string;
  readonly answer: (
    input: ReaderInput,
  ) => Effect.Effect<Schema.Json, ActionFailed, Actions | Uses<typeof FilesToolsApi.name>>;
  readonly inputs: Array<ReaderInput>;
}

// A reader whose action acme/readers/<key> answers what `answer` does, any JSON, and keeps the inputs
// it got.
export const reader = (key: Key, reads: string, answer: TestReader["answer"]): TestReader => ({
  key,
  reads,
  answer,
  inputs: [],
});

// The plugin acme/readers, which registers the readers in the order given.
export const withReaders = (...readers: ReadonlyArray<TestReader>): Mounted => {
  const run = (key: Key) => (input: ReaderInput) =>
    Effect.suspend(() => {
      const found = readers.find((each) => each.key === key);
      found?.inputs.push(input);
      return found?.answer(input) ?? Effect.succeed(null);
    });
  return [
    "acme-readers",
    Plugin.define(ReadersApi, {
      requires: [FilesToolsApi],
      setup: () =>
        Effect.gen(function* () {
          yield* Hooks.on(
            FilesToolsApi.hooks.readers,
            (before) =>
              Effect.succeed([
                ...before,
                ...readers.map(({ key, reads }) => ({ reads, read: ReadersApi.actions[key].name })),
              ]),
            { stage: "extend" },
          );
          return {
            chain: { run: run("chain") },
            demo: { run: run("demo") },
            pdf: { run: run("pdf") },
            slow: { run: run("slow") },
            web: { run: run("web") },
          };
        }),
    }),
  ];
};

const convertedLine = (version: number, n: number) => `v${version} line ${n}`;

// Converts each *.pdf file to a new text file under dir on each call, whose lines name the call's
// number.
export const pdfReader = (dir: string, lines = 3000) => {
  const copies: Array<string> = [];
  const pdf = reader("pdf", "PDF files, as text", ({ path }) =>
    Effect.gen(function* () {
      if (!path.startsWith("/") || !path.endsWith(".pdf")) return null;
      const version = copies.length + 1;
      const copy = `${dir}/copies/${version}/${path.split("/").at(-1)}.md`;
      copies.push(copy);
      yield* writeText(
        copy,
        Array.from({ length: lines }, (_, at) => `${convertedLine(version, at + 1)}\n`).join(""),
      );
      return { path: copy };
    }),
  );
  return { ...pdf, copies };
};

export const textOf = (input: typeof FilesToolsApi.actions.read.input.Type) =>
  Effect.map(readAny(input), ({ text }) => text);

export const rowsOf = (version: number, from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, at) => `${from + at}:${convertedLine(version, from + at)}`,
  );

export const nextOffset = (text: string) => Number(/continue with offset=(\d+)\]/u.exec(text)?.[1]);

export const pdf = "%PDF-1.7\u0000binary";

const EditorApi = Plugin.api("acme/editor", {});

// A plugin that puts these readers in place of those every plugin has registered.
export const onlyReaders = (readers: ReadonlyArray<Reader>): Mounted => [
  "acme-editor",
  Plugin.define(EditorApi, {
    setup: () =>
      Hooks.on(FilesToolsApi.hooks.readers, () => Effect.succeed(readers), { stage: "final" }),
  }),
];

const DescriberApi = Plugin.api("acme/describer", {});

// A plugin whose session-tools handler runs before pico/files-tools' and gives every tool the description
// "Custom <tool>.".
export const describing: Mounted = [
  "acme-describer",
  Plugin.define(DescriberApi, {
    requires: [ToolsApi],
    setup: () =>
      Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) =>
          Effect.succeed({
            ...value,
            groups: value.groups.map((group) => ({
              ...group,
              tools: group.tools.map((tool) => ({ ...tool, description: `Custom ${tool.tool}.` })),
            })),
          }),
        { stage: "init" },
      ),
  }),
];

export const missingReader = { reads: "nothing", read: ActionName.make("acme/gone/read") };
