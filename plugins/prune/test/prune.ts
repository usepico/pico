// Runs pico/prune on a real kernel with the real pico/transcript and pico/loop, beside a pico/models
// double whose requests wait until the test answers them, and a test plugin that answers tool calls.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Hooks } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { type ReplyPart, ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  fable,
  type HeldRequest,
  nextRequest,
  type ReplyInput,
  type ReplyOutput,
  reply,
  type ScriptedModels,
  scriptedModels,
} from "@usepico/models/testing";
import { prune } from "@usepico/prune";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll } from "@usepico/loop/testing";
export { fable, type ReplyInput, replyWith, text, user } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const ids = [
  "01KDVDNAZ9GMVY4WD7SY5WWXHK",
  "01KDVDNAZFKHP1DQ6EJXHTHPZS",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QT",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QV",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QW",
  "01KDVDNB2B3W6KX8M3RXZ0Q4QX",
].map((id) => InputId.make(id));

// The id of the session's nth input, from 1.
export const input = (nth: number): InputId => {
  const id = ids[nth - 1];
  if (id === undefined) throw new Error(`no input id ${nth}`);
  return id;
};

export const call = (id: string) =>
  ({
    type: "call",
    id: ToolCallId.make(id),
    name: ToolName.make("lpstat"),
    input: {},
  }) as const;

export const assistant = (parts: ReadonlyArray<ReplyPart>) => ({
  role: "assistant",
  model: fable,
  parts,
});

export const said = (words: string) => assistant([{ type: "text", text: words }]);

export const result = (id: string, failed: boolean, words: string) => ({
  role: "result",
  call: id,
  failed,
  parts: [{ type: "text", text: words }],
});

export const untilRunEnds = (session: SessionId, count: number) => until(session, runEnds(count));

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);

export const writeText = (path: string, content: string | Uint8Array) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* typeof content === "string"
      ? fs.writeFileString(path, content)
      : fs.writeFile(path, content);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const readBytes = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(path)).pipe(
    Effect.map((bytes) => new Uint8Array(bytes)),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const isDirectory = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map(({ type }) => type === "Directory"),
    Effect.orElseSucceed(() => false),
    Effect.provide(BunFileSystem.layer),
  );

export interface Session {
  readonly models: ScriptedModels;
  // pico/prune's data directory.
  readonly data: string;
  // The session's INDEX.md, which pico/prune reads.
  readonly index: string;
  // Answers the next request with reply, and returns that request's input.
  readonly answer: (reply: ReplyOutput) => Effect.Effect<ReplyInput>;
  // The next request, left unanswered.
  readonly next: Effect.Effect<HeldRequest>;
  readonly reply: (request: HeldRequest, reply: ReplyOutput) => Effect.Effect<void>;
  // Waits until the tool call with this id runs; it runs until the run is interrupted.
  readonly held: (id: string) => Effect.Effect<void>;
}

export interface Options {
  // Leaves pico/prune out of the kernel.
  readonly withoutPrune?: boolean;
  // More handlers test/ui registers, which sorts after pico/prune.
  readonly more?: () => Effect.Effect<void, never, Hooks>;
}

// The calls the tool-call handler of test/ui holds until the run is interrupted; it answers every
// other call with "ok".
const heldCalls = ["c2", "c3"];

// Runs script on a kernel in root, or a temp directory, once every plugin is up.
export const withSession = <A>(
  script: (session: Session) => Script<A>,
  options: Options = {},
  root?: string,
) =>
  Effect.gen(function* () {
    const dir = root ?? (yield* tempDir);
    const models = yield* scriptedModels;
    const started = new Map<string, Deferred.Deferred<void>>();
    for (const id of heldCalls) started.set(id, Deferred.makeUnsafe<void>());
    const data = `${dir}/prune`;
    const session: Session = {
      models,
      data,
      index: `${data}/${S1}/INDEX.md`,
      answer: (output) => Effect.map(answer(models, output), ({ input }) => input),
      next: nextRequest(models),
      reply: (request, output) => Effect.asVoid(reply(request, output)),
      held: (id) => {
        const deferred = started.get(id);
        return deferred === undefined ? Effect.die(`${id} is not held`) : Deferred.await(deferred);
      },
    };
    const handlers = Effect.andThen(
      Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) => {
          const hold = started.get(value.call.id);
          return hold === undefined
            ? Effect.succeed({ ...value, result: { failed: false, text: "ok" } })
            : Effect.andThen(Deferred.succeed(hold, undefined), Effect.never);
        },
        { stage: "extend" },
      ),
      options.more?.() ?? Effect.void,
    );
    const value = yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ...(options.withoutPrune === true ? [] : [["prune", prune] as const]),
      ],
      script(session),
      { dir, handlers },
    );
    const seen: ReadonlyArray<ReplyInput> = models.seen;
    return { value, seen };
  });

export const { create, send, notify, interrupt } = LoopApi.actions;
