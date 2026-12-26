import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { cssModules, importLine, type Source, withStylesheet } from "./css/bundled.ts";
import { builtinsLeftOut, outsideThePage, reachedFrom } from "./graph.ts";
import { macrosRefused } from "./macros.ts";
import type { PagePlugin } from "./request.ts";
import { sha256 } from "./sha256.ts";
import type { Shell } from "./shell.ts";

class NotBundled extends Data.TaggedError("NotBundled")<{ readonly problem: string }> {}

export interface Bundle {
  readonly files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>;
  // What each plugin's page half is made of, by package: the modules it imports and, for every file of
  // the user's in it, a hash of the text and what each import led to. The same for the same bundle.
  readonly madeOf: ReadonlyMap<string, string>;
}

export const entryOf = (pkg: string) => `plugin.${pkg.replace("/", "+")}.js`;

// Bun puts the path the build found a module at in place of these.
const nowhere = Object.fromEntries(
  ["__dirname", "__filename", "import.meta.dir", "import.meta.dirname"]
    .concat(["import.meta.path", "import.meta.filename", "import.meta.file"])
    .map((name) => [name, '"/"']),
);

const entriesOf = (
  plugins: ReadonlyArray<PagePlugin>,
  shell: Shell | undefined,
): Readonly<Record<string, string>> => ({
  ...(shell === undefined
    ? {}
    : {
        "page.js": `import ${JSON.stringify(shell.page)};`,
        "worker.js": `import ${JSON.stringify(shell.worker)};`,
      }),
  ...Object.fromEntries(
    plugins.map(({ package: pkg, ui }) => [
      entryOf(pkg),
      `export { default } from ${JSON.stringify(ui)};`,
    ]),
  ),
});

// Another one after any write to the file or in its place, also of the same text.
const versionOf = (file: string) =>
  Bun.file(file)
    .stat()
    .then(
      ({ ino, ctimeMs }) => `${ino} ${ctimeMs}`,
      () => "gone",
    );

const cssOf = (order: ReadonlyArray<string>, sheets: ReadonlyMap<string, string>) =>
  order.map((file) => sheets.get(file) ?? "").join("");

// One build of a shell and plugins with one copy of what they share. Every file is in one directory: a
// module that names a file beside it, as the database worker does its wasm, may end up in any of them.
export const bundle = (options: {
  readonly release: string;
  // A directory that exists. Bun shows and resolves the entries' virtual modules from it.
  readonly root: string;
  readonly plugins: ReadonlyArray<PagePlugin>;
  readonly shell: Shell | undefined;
}) =>
  Effect.gen(function* () {
    const { plugins, release, root, shell } = options;
    const path = yield* Path.Path;
    const files = Object.fromEntries(
      Object.entries(entriesOf(plugins, shell)).map(([name, code]) => [
        path.join(root, name),
        code,
      ]),
    );
    const isIn = (dir: string, file: string) => !path.relative(dir, file).startsWith("..");
    const ownerOf = (file: string) => plugins.find(({ dir }) => isIn(dir, file));
    const shownIn = (file: string) => path.relative(ownerOf(file)?.dir ?? release, file);
    // A file of the user's is its plugin's, also in a package there, of which another plugin may have
    // another version.
    const sourceOf = async (file: string): Promise<Source> => {
      if (!isIn(release, file))
        return { package: ownerOf(file)?.package ?? "", shown: shownIn(file) };
      let dir = path.dirname(file);
      while (dir !== path.dirname(dir)) {
        const manifest = Bun.file(path.join(dir, "package.json"));
        if (await manifest.exists()) {
          const { name } = await manifest.json();
          if (typeof name === "string") return { package: name, shown: path.relative(dir, file) };
        }
        dir = path.dirname(dir);
      }
      return { package: "", shown: path.basename(file) };
    };
    const sheets = new Map<string, string>();
    const isOurs = (file: string) => file in files || isIn(release, file);
    const versions = new Map<string, string>();
    const versionsNoted: Bun.BunPlugin = {
      name: "versions-noted",
      setup: (builder) => {
        builder.onLoad({ filter: /./u }, async ({ path: file }) => {
          if (!isOurs(file)) versions.set(file, await versionOf(file));
          return undefined;
        });
      },
    };
    const build = yield* Effect.promise(() =>
      Bun.build({
        entrypoints: Object.keys(files),
        files,
        root,
        target: "browser",
        format: "esm",
        splitting: true,
        minify: true,
        metafile: true,
        throw: false,
        naming: { entry: "[name].js", chunk: "chunk-[hash].js" },
        tsconfig: path.join(release, "tsconfig.json"),
        define: { "process.env.NODE_ENV": '"production"', ...nowhere },
        plugins: [
          versionsNoted,
          builtinsLeftOut,
          cssModules(sourceOf, sheets),
          macrosRefused({ isOurs, shown: shownIn }),
        ],
      }),
    );
    if (!build.success || build.metafile === undefined) {
      const [first] = build.logs.filter(({ level }) => level === "error");
      if (first === undefined) return yield* new NotBundled({ problem: "bun build failed" });
      const at = first.position;
      const where =
        at === null || at.line === 0
          ? ""
          : `${shownIn(path.resolve(at.file))}:${at.line}:${at.column}: `;
      return yield* new NotBundled({ problem: `${where}${first.message}` });
    }
    const { inputs } = build.metafile;
    const entryIn = (name: string) => path.relative("", path.join(root, name));
    const isAuthors = (file: string) => {
      const at = path.resolve(file);
      return (
        !at.split(path.sep).includes("node_modules") && plugins.some(({ dir }) => isIn(dir, at))
      );
    };
    for (const { package: pkg } of plugins) {
      const outside = outsideThePage(inputs, entryIn(entryOf(pkg)), isAuthors);
      if (outside === undefined) continue;
      const file = path.resolve(outside.file);
      const source = yield* Effect.promise(() => Bun.file(file).text());
      const line = importLine(source, outside.specifier);
      return yield* new NotBundled({
        problem: `${shownIn(file)}${line === undefined ? "" : `:${line}`}: imports ${outside.specifier}, ${outside.why}`,
      });
    }
    const graphs = new Map(
      plugins.map(({ package: pkg }) => [pkg, reachedFrom(inputs, entryIn(entryOf(pkg)))]),
    );
    const stylesheets = new Map(
      [...graphs].map(([pkg, order]) => [
        entryOf(pkg),
        cssOf(
          order.map((file) => path.resolve(file)),
          sheets,
        ),
      ]),
    );
    const outputs = yield* Effect.forEach(build.outputs, (output) =>
      Effect.promise(async () => {
        const name = path.basename(output.path);
        const css = stylesheets.get(name) ?? "";
        const bytes =
          css === ""
            ? new Uint8Array(await output.arrayBuffer())
            : new TextEncoder().encode(withStylesheet(await output.text(), css));
        return { path: name, bytes };
      }),
    );
    // Bun read a file between the two looks at its version. When they differ, it may have read another text
    // than is there now, so the file counts as one that no other build has.
    const hashOf = async (file: string) => {
      const bytes = await Bun.file(file)
        .bytes()
        .catch(() => new Uint8Array());
      return versions.get(file) === (await versionOf(file))
        ? sha256(bytes)
        : SecureRandom.uuidV4Unsafe();
    };
    // What Bun left out of the build is no file and keeps its name.
    const namedFrom = (dir: string, file: string) =>
      file in inputs ? path.relative(dir, path.resolve(file)) : file;
    const madeOf = yield* Effect.forEach(plugins, ({ package: pkg, dir }) =>
      Effect.promise(async () => {
        const entry = entryIn(entryOf(pkg));
        const parts = (graphs.get(pkg) ?? [])
          .filter((file) => file === entry || !isOurs(path.resolve(file)))
          .map(async (file) =>
            [
              // The entry is named for the process that builds.
              ...(file === entry ? [] : [namedFrom(dir, file), await hashOf(path.resolve(file))]),
              ...(inputs[file]?.imports ?? []).map((each) => namedFrom(dir, each.path)),
            ].join("\0"),
          );
        return [pkg, (await Promise.all(parts)).join("\0\0")] as const;
      }),
    );
    return { files: outputs, madeOf: new Map(madeOf) } satisfies Bundle;
  });
