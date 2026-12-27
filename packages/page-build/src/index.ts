import * as Duration from "effect/Duration";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { endsWithParent } from "./ends-with-parent.ts";
import { Current, Page, type Started } from "./page.ts";
import { type Failed, Outcome, type PagePlugin, Request } from "./request.ts";
import { sha256 } from "./sha256.ts";

export type { PagePlugin } from "./request.ts";

export class PageFailed extends Data.TaggedError("PageFailed")<{ readonly problem: string }> {
  override get message() {
    return `the window's page did not build: ${this.problem}`;
  }
}

// Twice this, for a page with the user's plugins and then one without, is part of the time a start
// may take before pico-launcher gives up on it.
const limit = Duration.seconds(10);

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  Stream.mkString(Stream.decodeText(stream));

// What the build child answers, or why it gave no answer.
const outcomeOf = (request: Request) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { out, release } = request;
    yield* fs.remove(out, { recursive: true, force: true });
    yield* fs.makeDirectory(out);
    // Set after it is made, as the umask may take bits from a mode given there.
    yield* fs.chmod(out, 0o700);
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      endsWithParent(
        [
          process.execPath,
          "--no-env-file",
          `--config=${release}/bunfig.toml`,
          `--tsconfig-override=${release}/tsconfig.json`,
          `${import.meta.dirname}/child.ts`,
          yield* Schema.encodeEffect(Request)(request),
        ],
        { cwd: out, env: { NODE_ENV: "production" } },
      ),
    );
    const [, stderr, status] = yield* Effect.all(
      [Stream.runDrain(child.stdout), text(child.stderr), child.exitStatus],
      { concurrency: "unbounded" },
    );
    const answer = yield* Effect.result(fs.readFileString(`${out}/result.json`));
    if (Result.isSuccess(answer)) return yield* Schema.decodeEffect(Outcome)(answer.success);
    const [said] = stderr.split("\n").filter((line) => /error/iu.test(line));
    return yield* Effect.fail(
      `the build ${status._tag === "Signaled" ? `was killed by ${status.signal}` : `exited with code ${status.code}`}${said === undefined ? "" : `: ${said.trim()}`}`,
    );
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: limit,
      orElse: () => Effect.fail(`the build did not finish within ${Duration.format(limit)}`),
    }),
    Effect.mapError((error) => (typeof error === "string" ? error : error.message)),
  );

const failedFor = (plugins: ReadonlyArray<PagePlugin>, why: string): ReadonlyArray<Failed> =>
  plugins.map(({ package: pkg }) => ({
    package: pkg,
    reason:
      plugins.length === 1
        ? `the window's page did not build with it: ${why}`
        : `the window's page did not build with the plugins in user/plugins/, and pico cannot tell which one is at fault: ${why}`,
  }));

// What a start left behind takes only space, so one that cannot be removed stops no start.
const cleared = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.remove(path, { recursive: true, force: true }),
  ).pipe(
    Effect.catch((error) => Effect.logWarning(`pico could not remove ${path}: ${error.message}`)),
  );

// Whether dir has the page id with every file as its page.json lists it.
const isWhole = (dir: string, id: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const page = yield* Effect.flatMap(
      fs.readFileString(`${dir}/page.json`),
      Schema.decodeEffect(Page),
    );
    const files = yield* Effect.forEach(page.shells.desktop, (file) =>
      Effect.map(
        fs.readFile(`${dir}/desktop/${file.path}`),
        (bytes) => bytes.length === file.size && sha256(bytes) === file.sha256,
      ),
    );
    return page.id === id && files.every(Boolean);
  }).pipe(Effect.orElseSucceed(() => false));

export interface BuiltPage {
  readonly id: string;
  // The user's plugins that are not in the page.
  readonly failed: ReadonlyArray<Failed>;
}

// Asks the build child for the page of the plugins in <out>/page, then for the page of pico's own
// alone when that gives no answer, and says which of the user's are not in it. <out> is emptied.
const askedPage = (options: {
  readonly release: string;
  readonly version: string;
  readonly out: string;
  readonly plugins: ReadonlyArray<PagePlugin>;
}) =>
  Effect.gen(function* () {
    const { version, out } = options;
    const users = options.plugins.filter(({ from }) => from === "user");
    const own = options.plugins.filter(({ from }) => from === "pico");
    const asked = (plugins: ReadonlyArray<PagePlugin>) =>
      outcomeOf({ release: options.release, version, out, plugins });
    const { outcome, failed } = yield* asked(options.plugins).pipe(
      Effect.map((outcome) => ({ outcome, failed: [] as ReadonlyArray<Failed> })),
      Effect.catch((why) =>
        users.length === 0
          ? Effect.fail(why)
          : Effect.map(asked(own), (outcome) => ({ outcome, failed: failedFor(users, why) })),
      ),
    );
    if (outcome._tag === "NotBuilt") return yield* Effect.fail(outcome.problem);
    return { id: outcome.id, failed: [...outcome.failed, ...failed] } satisfies BuiltPage;
  });

// Builds the page of the plugins in <dir>/build/page without touching a home, for a check that starts
// nothing. <dir> must exist and be the caller's own.
export const checkedPage = (options: {
  readonly release: string;
  readonly version: string;
  readonly dir: string;
  readonly plugins: ReadonlyArray<PagePlugin>;
}): Effect.Effect<
  BuiltPage,
  PageFailed,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // The bundler names files by their real paths.
    const release = yield* fs.realPath(options.release);
    return yield* askedPage({
      release,
      version: options.version,
      plugins: options.plugins,
      out: `${yield* fs.realPath(options.dir)}/build`,
    });
  }).pipe(
    Effect.mapError(
      (error) => new PageFailed({ problem: typeof error === "string" ? error : error.message }),
    ),
  );

// Builds the page of the plugins into <home>/page/<id>. Only the holder of the home's lock may call it.
export const buildPage = (options: {
  readonly home: string;
  readonly release: string;
  readonly version: string;
  readonly plugins: ReadonlyArray<PagePlugin>;
}): Effect.Effect<
  BuiltPage,
  PageFailed,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { home, version } = options;
    const pages = `${home}/page`;
    yield* fs.makeDirectory(pages, { recursive: true });
    yield* fs.chmod(pages, 0o700);
    for (const name of yield* fs.readDirectory(pages))
      if (name.startsWith(".next-")) yield* cleared(`${pages}/${name}`);
    // The bundler names files by their real paths.
    const release = yield* fs.realPath(options.release);
    const out = `${yield* fs.realPath(pages)}/.next-${process.pid}`;
    const outcome = yield* askedPage({ release, version, out, plugins: options.plugins });
    // The same id is the same page, which a window may have open.
    const page = `${pages}/${outcome.id}`;
    if (!(yield* isWhole(page, outcome.id))) {
      if (yield* fs.exists(page)) yield* fs.rename(page, `${out}/damaged`);
      yield* fs.rename(`${out}/page`, page);
    }
    yield* cleared(out);
    return outcome;
  }).pipe(
    Effect.mapError(
      (error) => new PageFailed({ problem: typeof error === "string" ? error : error.message }),
    ),
  );

const currentFile = (home: string) => `${home}/page/current.json`;

// The last start of this home that became ready, or none when its file is missing or not whole.
export const readCurrent = (home: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(currentFile(home))).pipe(
    Effect.flatMap(Schema.decodeEffect(Current)),
    Effect.option,
  );

// Makes the page of a start that is ready the one windows open, and removes every page but it and the
// one before, whose files an open window may still load.
export const openPage = (home: string, started: Started) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const last = Option.getOrUndefined(yield* readCurrent(home));
    const previous =
      last === undefined ? null : last.page === started.page ? last.previous : last.page;
    const text = yield* Schema.encodeEffect(Current)({ ...started, previous, pid: process.pid });
    const next = `${home}/page/.next-current.json`;
    yield* fs.writeFileString(next, text);
    yield* fs.chmod(next, 0o600);
    yield* fs.rename(next, currentFile(home));
    const kept = new Set(["current.json", started.page, previous]);
    for (const name of yield* fs.readDirectory(`${home}/page`))
      if (!kept.has(name)) yield* cleared(`${home}/page/${name}`);
  }).pipe(Effect.mapError((error) => new PageFailed({ problem: error.message })));
