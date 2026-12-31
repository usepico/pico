// Runs pico/html on a real kernel with the real pico/transcript and pico/loop, whose models are
// scripted, beside the plugins it requires.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import type * as Schema from "effect/Schema";
import { type KernelOptions, type Script, withKernel } from "@usepico/kernel/testing";
import type { ActionFailed } from "@usepico/kernel-api";
import { Actions } from "@usepico/kernel-api";
import filesUi from "@usepico/files-ui";
import { html } from "@usepico/html";
import { HtmlApi } from "@usepico/html/api";
import htmlUi from "@usepico/html-ui";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer, fable, type ScriptedModels, scriptedModels, text } from "@usepico/models/testing";
import markdownUi from "@usepico/markdown-ui";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import ui from "@usepico/ui";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

// Starts a kernel whose data is under dir, creates S1 and S2 in cwd, and runs script with the models
// whose replies the script gives. The home folder is dir/home.
export const withReplies = <A>(
  dir: string,
  script: (models: ScriptedModels) => Script<A>,
  options: {
    readonly handlers?: KernelOptions["handlers"];
    readonly transcripts?: typeof transcript;
    readonly cwd?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        ["transcript", options.transcripts ?? transcript],
        ["models", models.definition],
        ["loop", loop],
        ["ui", ui],
        ["markdown-ui", markdownUi],
        ["files-ui", filesUi],
        ["html-ui", htmlUi],
        ["html", html],
      ],
      Effect.andThen(
        Effect.forEach([S1, S2], (id) =>
          Actions.call(LoopApi.actions.create, { id, cwd: options.cwd ?? dir, model: fable }),
        ),
        script(models),
      ),
      { dir, ...(options.handlers === undefined ? {} : { handlers: options.handlers }) },
    );
  });

export const remove = (session: SessionId) =>
  Effect.andThen(
    Actions.call(LoopApi.actions.archive, { session, archived: true }),
    Actions.call(LoopApi.actions.delete, { session }),
  );

const inFiles = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// Every file and folder pico/html keeps under dir.
export const kept = (dir: string) =>
  inFiles((fs) => fs.readDirectory(`${dir}/html`, { recursive: true })).pipe(
    Effect.map((names) => names.toSorted()),
    Effect.orElseSucceed(() => [] as Array<string>),
  );

export const write = (path: string, content: string | Uint8Array) =>
  inFiles((fs) =>
    typeof content === "string" ? fs.writeFileString(path, content) : fs.writeFile(path, content),
  );

export const makeFolder = (path: string) =>
  inFiles((fs) => fs.makeDirectory(path, { recursive: true }));

export const removeFile = (path: string) => inFiles((fs) => fs.remove(path));

export const sha256 = (bytes: Uint8Array | string) =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

export const read = (input: typeof HtmlApi.actions.read.input.Encoded) =>
  Actions.call(HtmlApi.actions.read, input as never);

// The message an action call failed with; a call that succeeds fails the test.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });

interface Stored {
  readonly content: Schema.Json;
  readonly embeds?: ReadonlyArray<{
    readonly path: string;
    readonly type: string;
    readonly data: { readonly session: string; readonly hash: string; readonly name: string };
  }>;
}

// The model-result that the reply said makes in a new run of S1.
export const replied = (models: ScriptedModels, said: string, session = S1) =>
  Effect.gen(function* () {
    const id = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
    yield* Actions.call(LoopApi.actions.send, { session, id, text: "show me" });
    yield* answer(models, text(said));
    const entries = yield* until(session, runEnds(1));
    return entries.find(({ kind }) => kind === "model-result")?.data as unknown as Stored;
  });

// A pico/transcript whose next session lookup, once armed, answers and then waits until release is
// done. The lookup is held after its answer is decided, so a delete can finish in between.
export const holdingLookup = (
  reached: Deferred.Deferred<void>,
  release: Deferred.Deferred<void>,
) => {
  let armed = false;
  return {
    arm: Effect.sync(() => {
      armed = true;
    }),
    transcript: {
      ...transcript,
      setup: () =>
        Effect.map(transcript.setup(), (handlers) => ({
          ...handlers,
          session: {
            run: (input, call) =>
              Effect.tap(handlers.session.run(input, call), () =>
                Effect.suspend(() => {
                  if (!armed) return Effect.void;
                  armed = false;
                  return Effect.andThen(
                    Deferred.succeed(reached, undefined),
                    Deferred.await(release),
                  );
                }),
              ),
          },
        })),
    } satisfies typeof transcript,
  };
};
