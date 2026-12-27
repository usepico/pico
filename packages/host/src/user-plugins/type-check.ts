import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { endsWithParent } from "@usepico/page-build/ends-with-parent";
import { isPackageName } from "../package-name.ts";
import { parsedJson } from "../parsed-json.ts";
import type { UserPlugin } from "./user-folders.ts";

// For all checks together, so that however many hang, the start stays far inside the time
// pico-launcher gives a daemon to become ready.
const limit = Duration.seconds(20);

// tsc uses every core and about 250 MB, so more at once take the memory and save no time.
const atOnce = 4;

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  Stream.mkString(Stream.decodeText(stream));

// The package's own bin starts a JavaScript runtime only to find this file.
const nativeTsc = (release: string) =>
  Effect.try({
    try: () => {
      const typescript = Bun.resolveSync("typescript/package.json", `${release}/packages/host`);
      const native = Bun.resolveSync(
        `@typescript/typescript-${process.platform}-${process.arch}/package.json`,
        typescript,
      );
      return native.replace(/package\.json$/u, "lib/tsc");
    },
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  });

const errorLine = /^(\S.*?)\((\d+),(\d+)\): error (TS\d+): (.*)$/u;

// tsc's two errors for an import it finds nothing for.
const notFound = new Set(["TS2307", "TS2882"]);

const missingPackage = (code: string, message: string) => {
  if (!notFound.has(code)) return undefined;
  const [, specifier = ""] = /'([^']+)'/u.exec(message) ?? [];
  const name = specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/");
  return isPackageName(name) ? name : undefined;
};

export interface Check {
  // Where a user finds the plugin, such as user/plugins/when.
  readonly folder: string;
  readonly plugin: UserPlugin;
}

interface Diagnostic {
  readonly file: string;
  readonly at: string;
  readonly code: string;
  readonly message: string;
}

const diagnostics = (output: string): ReadonlyArray<Diagnostic> =>
  output.split("\n").flatMap((text) => {
    const [, file = "", line = "", column = "", code = "", message = ""] =
      errorLine.exec(text) ?? [];
    return file === "" ? [] : [{ file, at: `${line}:${column}`, code, message }];
  });

// npm links a package that is a folder elsewhere, and tsc names the files of one by their real paths.
// npm also links a workspace's own packages above them, and the plugin may be one.
const packagesFor = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const inside = (parent: string) =>
      Effect.map(
        Effect.orElseSucceed(fs.readDirectory(parent), () => []),
        (names) => names.map((name) => path.join(parent, name)),
      );
    const found: Array<string> = [];
    for (let at = dir, above = ""; at !== above; above = at, at = path.dirname(at))
      for (const entry of yield* inside(path.join(at, "node_modules")))
        for (const link of path.basename(entry).startsWith("@") ? yield* inside(entry) : [entry])
          found.push(yield* Effect.orElseSucceed(fs.realPath(link), () => link));
    return found.filter((pkg) => path.relative(pkg, dir).startsWith(".."));
  });

// tsc names files from the plugin's directory, where it runs. An error in a file of the release or of
// an npm package is not the plugin's.
const firstOwn = (errors: ReadonlyArray<Diagnostic>, release: string, dir: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const isIn = (parent: string, file: string) =>
      !path.relative(parent, path.resolve(dir, file)).startsWith("..");
    const own = errors.filter(
      ({ file }) =>
        !path.relative(dir, path.resolve(dir, file)).split(path.sep).includes("node_modules") &&
        !isIn(release, file),
    );
    if (own.length === 0) return undefined;
    const packages = yield* packagesFor(dir);
    return own.find(({ file }) => !packages.some((pkg) => isIn(pkg, file)));
  });

// The release's tsconfig.json gives this file to an import of a module that pico's effect and packages
// do not have.
const notInPico = /^Module '(.+)' was resolved to '.*\/no-such-module\.d\.in-pico\.ts'/u;

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const listsPackage = (dir: string, name: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(`${dir}/package.json`)).pipe(
    Effect.map((text) => {
      const manifest = parsedJson(text);
      return (
        Result.isSuccess(manifest) &&
        typeof manifest.success === "object" &&
        manifest.success !== null &&
        dependencyFields.some((field) => {
          const listed: unknown = Reflect.get(manifest.success as object, field);
          return typeof listed === "object" && listed !== null && Object.hasOwn(listed, name);
        })
      );
    }),
    Effect.orElseSucceed(() => false),
  );

const installHint = (check: Check, missing: string) =>
  Effect.map(listsPackage(check.plugin.dir, missing), (listed) =>
    listed ? "; run `pico plugins install`" : `; run \`npm install ${missing}\` in ${check.folder}`,
  );

const described = ({ file, at, code, message }: Diagnostic, check: Check) =>
  Effect.gen(function* () {
    const [, lacking] = notInPico.exec(message) ?? [];
    if (lacking !== undefined) {
      const owner = lacking.startsWith("effect/") ? "pico's effect" : "pico";
      return `${file}:${at}: ${owner} has no module '${lacking}' (${code})`;
    }
    const missing = missingPackage(code, message);
    const hint = missing === undefined ? "" : yield* installHint(check, missing);
    return `${file}:${at}: ${message} (${code})${hint}`;
  });

const configOf = (release: string, { main, ui }: UserPlugin) =>
  JSON.stringify({
    extends: `${release}/tsconfig.json`,
    files: ui === undefined ? [main] : [main, ui],
  });

const problemOf = (tsc: string, config: string, release: string, check: Check) =>
  Effect.gen(function* () {
    const { stdout, stderr, exitStatus } = yield* ChildProcessSpawner.ChildProcessSpawner.use(
      (spawner) =>
        spawner.spawn(
          endsWithParent([tsc, "-p", config, "--pretty", "false"], {
            cwd: check.plugin.dir,
            // tsc names files from PWD when that is a link to its working directory, as it is for a pico
            // started from a linked plugin folder.
            env: { PWD: check.plugin.dir },
          }),
        ),
    );
    const [out, err, status] = yield* Effect.all([text(stdout), text(stderr), exitStatus], {
      concurrency: "unbounded",
    });
    if (status._tag === "Signaled") return `its type check was killed by ${status.signal}`;
    if (status.code === 0) return undefined;
    const errors = diagnostics(out);
    const first = yield* firstOwn(errors, release, check.plugin.dir);
    if (first !== undefined) return yield* described(first, check);
    if (errors.length > 0) return undefined;
    const [said = `tsc exited with code ${status.code}`] = `${out}\n${err}`
      .split("\n")
      .filter((line) => line.trim() !== "");
    return `its type check failed: ${said}`;
  }).pipe(
    Effect.scoped,
    Effect.catchTag("PlatformError", (error) =>
      Effect.succeed(`its type check did not run: ${error.message}`),
    ),
  );

// Each folder whose plugin has a type error against the release's effect and packages, with the first
// one, or with why its check gave no answer. dir is emptied and removed again, so it must be the
// caller's own.
export const typeProblems = (dir: string, release: string, checks: ReadonlyArray<Check>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(release);
    const tsc = yield* nativeTsc(root);
    const emptied = fs.remove(dir, { recursive: true, force: true });
    yield* Effect.acquireRelease(
      Effect.andThen(emptied, fs.makeDirectory(dir, { recursive: true })),
      () => Effect.ignore(emptied, { log: true }),
    );
    const end = (yield* Clock.currentTimeMillis) + Duration.toMillis(limit);
    const problems = yield* Effect.forEach(
      checks,
      (check, index) =>
        Effect.gen(function* () {
          const config = `${dir}/${index}.json`;
          yield* fs.writeFileString(config, configOf(root, check.plugin));
          const left = Math.max(0, end - (yield* Clock.currentTimeMillis));
          const problem = yield* problemOf(tsc, config, root, check).pipe(
            Effect.timeoutOrElse({
              duration: left,
              orElse: () =>
                Effect.succeed(`its type check did not finish within ${Duration.format(limit)}`),
            }),
          );
          return problem === undefined ? [] : [[check.folder, problem] as const];
        }),
      { concurrency: atOnce },
    );
    return new Map(problems.flat());
  }).pipe(
    Effect.scoped,
    Effect.catch((error) => {
      const reason = `its type check did not run: ${typeof error === "string" ? error : error.message}`;
      return Effect.succeed(new Map(checks.map(({ folder }) => [folder, reason])));
    }),
  );
