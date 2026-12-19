import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, Kernel as KernelService } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, runEnds as ended, until } from "@usepico/loop/testing";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  fable,
  type ReplyInput,
  type ReplyOutput,
  replyWith,
  scriptedModels,
} from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { workspaces } from "@usepico/workspaces";
import { WorkspacesApi } from "@usepico/workspaces/api";

export { tempDir } from "@usepico/kernel/testing";
export { fable, type ReplyInput, text } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

export const calls = (name: string, input: Schema.Json) =>
  replyWith([{ type: "call", id: ToolCallId.make("call_1"), name: ToolName.make(name), input }]);

export const isDirectory = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return (yield* fs.stat(path)).type === "Directory";
  }).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => false),
  );

export const writeFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, "")).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export type SystemPart = (typeof LoopApi.hooks.request.value.Type)["system"][number];

export interface Session {
  readonly answer: (output: ReplyOutput) => Effect.Effect<ReplyInput>;
  readonly seen: ReadonlyArray<ReadonlyArray<SystemPart>>;
}

export interface Settings {
  readonly tools?: boolean;
}

export const asUi = <A>(
  dir: string,
  script: (session: Session) => Script<A>,
  settings: Settings = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const seen: Array<ReadonlyArray<SystemPart>> = [];
    const session: Session = {
      seen,
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
    };
    return yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["tools", tools],
        ["workspaces", workspaces, settings],
      ],
      script(session),
      {
        dir,
        handlers: Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.sync(() => {
              seen.push(request.system);
              return request;
            }),
          { stage: "filter" },
        ),
      },
    );
  });

export const create = (name: string, projects: ReadonlyArray<string>) =>
  Effect.map(Actions.call(WorkspacesApi.actions.create, { name, projects }), ({ id }) => id);

export const list = (archived?: boolean) =>
  Actions.call(WorkspacesApi.actions.list, archived === undefined ? {} : { archived });

// Calls an action by name with raw JSON, as a client does, so the action's input decoder sees it.
export const called = (name: string, input: Schema.Json) => KernelService.call(name, input);

export const started = (session: SessionId, cwd: string, input = I1) =>
  Effect.andThen(
    Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable }),
    Actions.call(LoopApi.actions.send, { session, id: input, text: "hi" }),
  );

export const runEnds = (session: SessionId, count: number) =>
  Effect.asVoid(until(session, ended(count)));

const resultOf = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }));

export const results = (session: SessionId) =>
  Effect.map(readAll(session), (entries) =>
    entries.flatMap(({ kind, data }) => (kind === "tool-result" ? [resultOf(data).text] : [])),
  );
