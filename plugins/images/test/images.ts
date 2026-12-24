// Runs pico/images on a real kernel with the real pico/transcript and pico/loop, whose models are
// scripted, and a test plugin that calls their actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { ImagesApi } from "@usepico/images/api";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { fable, scriptedModels } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

export const add = (session: SessionId, data: Uint8Array) =>
  Actions.call(ImagesApi.actions.add, { session, data });

export const read = (input: typeof ImagesApi.actions.read.input.Type) =>
  Actions.call(ImagesApi.actions.read, input);

// Starts a kernel whose data is under dir, runs script once every plugin is up, and stops the kernel
// when the script ends.
export const withImages = <A>(dir: string, script: Script<A>) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* withKernel(
      [
        ["transcript", transcript],
        ["models", models.definition],
        ["loop", loop],
        ["images", images],
      ],
      script,
      { dir },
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
