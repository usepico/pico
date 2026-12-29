import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { cssModules, importLine, type Source, withStylesheet } from "./css/bundled.ts";
import { builtinsLeftOut, outsideThePage, reachedFrom } from "./graph.ts";
import { macrosRefused } from "./macros.ts";
import type { PagePlugin } from "./request.ts";
import { sha256 } from "./sha256.ts";
import type { ShellName } from "./page.ts";
import type { Shell } from "./shell.ts";

class NotBundled extends Data.TaggedError("NotBundled")<{ readonly problem: string }> {}

interface BuiltFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export type Shells = Readonly<Partial<Record<ShellName, Shell>>>;

export interface Bundle {
  // The files of each shell asked for, named from the directory of its page: its page.js and worker.js, every
  // plugin's module, and the chunks these reach.
  readonly shells: Readonly<Partial<Record<ShellName, ReadonlyArray<BuiltFile>>>>;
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
  shells: Shells,
): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(
    Object.entries(shells).flatMap(([name, shell]) => [
      [`${name}.page.js`, `import ${JSON.stringify(shell.page)};`],
      [`${name}.worker.js`, `import ${JSON.stringify(shell.worker)};`],
    ]),
  ),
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

// One build of the shells and plugins with one copy of what they share, so that the phone's page and the
// desktop's cost one build. Each shell's page.js and worker.js are entries of their own under the shell's name,
// and everything else is in the root, where a module that names a file beside it, as the database worker does
// its wasm, may end up in any of them. A shell gets the files its entries reach and every plugin's module.
export const bundle = (options: {
  readonly release: string;
  // A directory that exists. Bun shows and resolves the entries' virtual modules from it.
  readonly root: string;
  readonly plugins: ReadonlyArray<PagePlugin>;
  readonly shells: Shells;
}) =>
  Effect.gen(function* () {
    const { plugins, release, root, shells } = options;
    const path = yield* Path.Path;
    const files = Object.fromEntries(
      Object.entries(entriesOf(plugins, shells)).map(([name, code]) => [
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
    const isOurs = (file: string) => path.normalize(file) in files || isIn(release, file);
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
        const name = path.normalize(output.path);
        const css = stylesheets.get(path.basename(name)) ?? "";
        const bytes =
          css === ""
            ? new Uint8Array(await output.arrayBuffer())
            : new TextEncoder().encode(withStylesheet(await output.text(), css));
        return { path: name, bytes };
      }),
    );
    const reached = (starts: ReadonlyArray<string>) => {
      const seen = new Set<string>();
      const pending = starts.map((name) => path.normalize(name));
      for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
        if (seen.has(name)) continue;
        seen.add(name);
        for (const each of build.metafile?.outputs[`./${name}`]?.imports ?? [])
          pending.push(path.normalize(each.path));
      }
      return seen;
    };
    const shellOf = (file: string) =>
      Object.keys(shells).find((name) => file.startsWith(`${name}.`));
    const shared = outputs.filter(({ path: file }) => shellOf(file) === undefined);
    const byShell = Object.fromEntries(
      Object.keys(shells).map((name) => {
        const own = outputs.filter(({ path: file }) => shellOf(file) === name);
        const reach = reached([
          ...own.map(({ path: file }) => file),
          ...plugins.map(({ package: pkg }) => entryOf(pkg)),
        ]);
        return [
          name,
          [
            ...own.map(({ path: file, bytes }) => ({ path: file.slice(name.length + 1), bytes })),
            ...shared.filter(({ path: file }) => reach.has(file) || !file.endsWith(".js")),
          ],
        ];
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
    return { shells: byShell, madeOf: new Map(madeOf) } satisfies Bundle;
  });
