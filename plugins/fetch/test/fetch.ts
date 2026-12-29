// Runs pico/fetch on a real kernel with the real pico/files-tools, pico/images, pico/transcript,
// pico/models, pico/pi-providers, pico/loop and pico/tools, whose model requests a double of Anthropic's
// endpoint answers, and reads URLs of a server the test starts on this machine. HTML and JSON are
// converted in real Bun processes.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import { type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { fetch } from "@usepico/fetch";
import { filesTools } from "@usepico/files-tools";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPiProviders, fakeAnthropic, type Reply } from "@usepico/pi-providers/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

type Answer = Response | Promise<Response>;

// A server on this machine that answers each path with what `routes` has for it, and keeps the
// requests it got. Its port refuses connections again once the scope closes.
export const site = (routes: Readonly<Record<string, (request: Request) => Answer>>) =>
  Effect.gen(function* () {
    const requests: Array<Request> = [];
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          idleTimeout: 0,
          fetch: (request) => {
            requests.push(request);
            const { pathname } = new URL(request.url);
            return routes[pathname]?.(request) ?? new Response("no such page", { status: 404 });
          },
        }),
      ),
      (running) => Effect.promise(() => running.stop(true)),
    );
    return { at: `http://127.0.0.1:${server.port}`, requests };
  });

export const typed = (type: string, body: string | Uint8Array<ArrayBuffer>) => () =>
  new Response(body, { headers: type === "" ? {} : { "content-type": type } });

export const html = (body: string) => typed("text/html; charset=utf-8", body);

export const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } });

export const bytes = (...values: ReadonlyArray<number | string>) =>
  Uint8Array.from(
    values.flatMap((value) =>
      typeof value === "number" ? [value] : [...new TextEncoder().encode(value)],
    ),
  );

type ReadInput = typeof FilesToolsApi.actions.read.input.Type;

export const read = (input: ReadInput) => Actions.call(FilesToolsApi.actions.read, input);

export const textOf = (path: string, more: Omit<ReadInput, "path"> = {}) =>
  Effect.map(read({ path, session: S1, ...more }), ({ text }) => text);

// What read shows of a text, without its header, its line numbers and the lines about what is left.
export const shownText = (path: string, more: Omit<ReadInput, "path"> = {}) =>
  Effect.map(textOf(path, more), (text) =>
    text
      .split("\n")
      .slice(1)
      .flatMap((line) => /^\d+:(.*)$/u.exec(line)?.[1] ?? [])
      .join("\n"),
  );

// The message an action call failed with; a call that succeeds fails the test.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });

export const create = (session: SessionId) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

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

const downloads = (dir: string) => `${dir}/data/fetch`;

// Every file pico/fetch keeps under dir, by its path in the plugin's data directory.
export const kept = (dir: string) =>
  inFiles((fs) =>
    Effect.flatMap(fs.readDirectory(downloads(dir), { recursive: true }), (names) =>
      Effect.filter(names.toSorted(), (name) =>
        Effect.map(fs.stat(`${downloads(dir)}/${name}`), ({ type }) => type === "File"),
      ),
    ),
  );

// The path of the whole page that the first line of what read shows names, or none.
export const wholePageIn = (text: string) =>
  /^1:\[main content only, about \d+% of the page's text; to read the whole page as markdown: (.+)\]$/mu.exec(
    text,
  )?.[1] ?? "none";

export const writeText = (path: string, text: string) =>
  inFiles((fs) =>
    Effect.andThen(
      fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true }),
      fs.writeFileString(path, text),
    ),
  );

export const writeDownload = (dir: string, name: string, written: number) =>
  Effect.andThen(
    writeText(`${downloads(dir)}/${name}`, "old"),
    inFiles((fs) => fs.utimes(`${downloads(dir)}/${name}`, written / 1000, written / 1000)),
  );

// The pids of the converters this process runs.
export const converters = Effect.sync(() =>
  Bun.spawnSync(["pgrep", "-f", ` (html|json) ${process.pid}( |$)`])
    .stdout.toString()
    .split("\n")
    .filter((line) => line !== "")
    .map(Number),
);

export const until = <A, E, R>(effect: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (;;) {
      const value = yield* effect;
      if (done(value)) return value;
      yield* Effect.promise(() => Bun.sleep(10));
    }
  });

// Starts a kernel whose data is under dir/data, with the model endpoint answering `replies`, with the
// plugins in `more`, and without pico/fetch when `off` is true. Runs script once every plugin is up,
// and stops the kernel after it.
export const withFetch = <A>(
  dir: string,
  script: Script<A>,
  {
    replies = [],
    more = [],
    off = false,
  }: {
    readonly replies?: ReadonlyArray<Reply>;
    readonly more?: ReadonlyArray<Mounted>;
    readonly off?: boolean;
  } = {},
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
        ...(off ? [] : [["fetch", fetch] as const]),
        ...more,
      ],
      script,
      { dir: data, user: `${dir}/user`, homedir: `${dir}/home` },
    );
    return { result, bodies: fake.bodies };
  });
