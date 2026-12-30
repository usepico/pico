// Runs pico/files-tools on a real kernel with the real pico/transcript, pico/models and pico/pi-providers, whose
// requests a fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, with a home
// directory the test gives, and a test plugin that calls the loop's and pico/files-tools' actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import { type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { filesTools } from "@usepico/files-tools";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPiProviders, fakeAnthropic, type Reply } from "@usepico/pi-providers/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { runEnds, toolResults, until } from "@usepico/loop/testing";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export const readAny = (input: typeof FilesToolsApi.actions.read.input.Type) =>
  Actions.call(FilesToolsApi.actions.read, input);

// Reads a text file; an image fails the test.
export const read = (input: typeof FilesToolsApi.actions.read.input.Type) =>
  Effect.flatMap(readAny(input), (output) =>
    "tag" in output ? Effect.succeed(output) : Effect.die(new Error(`${input.path} is an image`)),
  );

// Reads an image; a text file fails the test.
export const readImage = (input: typeof FilesToolsApi.actions.read.input.Type) =>
  Effect.flatMap(readAny(input), (output) =>
    "images" in output ? Effect.succeed(output) : Effect.die(new Error(`${input.path} is text`)),
  );

export const find = (input: typeof FilesToolsApi.actions.find.input.Type) =>
  Actions.call(FilesToolsApi.actions.find, input);

export const edit = (input: typeof FilesToolsApi.actions.edit.input.Type) =>
  Actions.call(FilesToolsApi.actions.edit, input);

export const write = (input: typeof FilesToolsApi.actions.write.input.Type) =>
  Actions.call(FilesToolsApi.actions.write, input);

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeBytes = (path: string, bytes: Uint8Array) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFile(path, bytes)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const removeFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const readText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map(({ mode }) => mode & 0o777),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const setMode = (path: string, mode: number) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// Sets path's mode until the scope closes, then gives it back 0o755 so the temp directory can go.
export const withMode = (path: string, mode: number) =>
  Effect.acquireRelease(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)),
    () => Effect.orDie(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, 0o755))),
  ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const listDir = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(path, { recursive: true })).pipe(
    Effect.map((names) => names.toSorted()),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// Starts a kernel whose data is under dir/data, with dir/home as the homedir, with the model endpoint
// answering `replies`, and with the plugins in `more`, runs script once every plugin is up, and stops
// the kernel when the script ends.
export const withFiles = <A>(
  dir: string,
  script: Script<A>,
  replies: ReadonlyArray<Reply> = [],
  more: ReadonlyArray<Mounted> = [],
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const data = `${dir}/data`;
    const piProviders = yield* anthropicPiProviders(fake, data);
    const result = yield* withKernel(
      [
        ["transcript", transcript],
        ["images", images],
        ["models", models],
        ...piProviders.mounts,
        ["loop", loop],
        ["tools", tools],
        ["files-tools", filesTools],
        ...more,
      ],
      script,
      { dir: data, user: `${dir}/user`, homedir: `${dir}/home` },
    );
    return { result, bodies: fake.bodies };
  });

export const createS1 = (cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });

// Creates S1 in cwd and sends it one input.
export const ask = (text: string, cwd: string) =>
  Effect.andThen(createS1(cwd), Actions.call(LoopApi.actions.send, { session: S1, id: I1, text }));

export const askAndWait = (text: string, cwd: string) =>
  Effect.andThen(ask(text, cwd), until(S1, runEnds(1)));

// The message an action call failed with; a call that succeeds fails the test.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });
