// Runs pico/images on a real kernel with the real pico/transcript and pico/loop, whose models are
// scripted, and a test plugin that calls their actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import type * as Schema from "effect/Schema";
import { type KernelOptions, type Script, withKernel } from "@usepico/kernel/testing";
import { type ActionFailed, Actions, Plugin } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { ImagesApi } from "@usepico/images/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer, fable, type ScriptedModels, scriptedModels, text } from "@usepico/models/testing";
import markdownUi from "@usepico/markdown-ui";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
export const NEVER = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TV");

export const noSession = (session: SessionId) => `no session has the id ${session}`;

export const add = (session: SessionId, data: Uint8Array) =>
  Actions.call(ImagesApi.actions.add, { session, data });

export const read = (input: typeof ImagesApi.actions.read.input.Type) =>
  Actions.call(ImagesApi.actions.read, input);

// Starts a kernel whose data is under dir, creates the sessions S1, S2 and S3, runs script once every
// plugin is up, and stops the kernel when the script ends.
export const withImages = <A>(
  dir: string,
  script: Script<A>,
  handlers?: NonNullable<KernelOptions["handlers"]>,
  transcripts: typeof transcript = transcript,
) =>
  withReplies(
    dir,
    () =>
      Effect.andThen(
        Effect.forEach([S1, S2, S3], (id) =>
          Actions.call(LoopApi.actions.create, { id, cwd: "/tmp/w", model: fable }),
        ),
        script,
      ),
    handlers,
    transcripts,
  );

// withImages, with the models whose replies the script gives. The home folder is dir/home.
export const withReplies = <A>(
  dir: string,
  script: (models: ScriptedModels) => Script<A>,
  handlers?: KernelOptions["handlers"],
  transcripts: typeof transcript = transcript,
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        ["transcript", transcripts],
        ["models", models.definition],
        ["loop", loop],
        ["images", images],
        ["ui", Plugin.define(UiApi, { setup: () => Effect.succeed({}) })],
        ["markdown-ui", markdownUi],
      ],
      script(models),
      { dir, ...(handlers === undefined ? {} : { handlers }) },
    );
  });

export const createArchived = (session: SessionId) =>
  Effect.andThen(
    Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable }),
    Actions.call(LoopApi.actions.archive, { session, archived: true }),
  );

export const remove = (session: SessionId) => Actions.call(LoopApi.actions.delete, { session });

const inFiles = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// Every file and folder pico/images keeps under dir.
export const kept = (dir: string) =>
  inFiles((fs) => fs.readDirectory(`${dir}/images`, { recursive: true })).pipe(
    Effect.map((names) => names.toSorted()),
  );

export const readBytes = (path: string) =>
  Effect.map(
    inFiles((fs) => fs.readFile(path)),
    (bytes) => new Uint8Array(bytes),
  );

export const readFile = (path: string, session?: SessionId) =>
  Actions.call(ImagesApi.actions["read-file"], {
    path,
    raw: false,
    ...(session === undefined ? {} : { session }),
  });

export const writeBytes = (path: string, bytes: Uint8Array) =>
  inFiles((fs) => fs.writeFile(path, bytes));

export const removeFile = (path: string) => inFiles((fs) => fs.remove(path));

export const sha256 = (bytes: Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// The message an action call failed with; a call that succeeds fails the test.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });

export const makeFolder = (path: string) =>
  inFiles((fs) => fs.makeDirectory(path, { recursive: true }));

export const link = (target: string, path: string) => inFiles((fs) => fs.symlink(target, path));

// The session's run whose reply is said, and the model-result it stores.
export const replied = (models: ScriptedModels, cwd: string, said: string, asked = "show me") =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });
    const id = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
    yield* Actions.call(LoopApi.actions.send, { session: S1, id, text: asked });
    yield* answer(models, text(said));
    const entries = yield* until(S1, runEnds(1));
    return entries.find(({ kind }) => kind === "model-result")?.data as {
      readonly content: Schema.Json;
      readonly embeds?: ReadonlyArray<{ readonly path: string; readonly data: Schema.Json }>;
    };
  });

// A pico/transcript whose next session lookup, once armed, answers and then waits until release
// is done. The lookup is held after its answer is decided, so a delete can finish in between.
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
