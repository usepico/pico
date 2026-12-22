import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "@babel/parser";
import { traverseFast } from "@babel/types";
import * as Result from "effect/Result";
import {
  digestOf,
  loadRecorder,
  manifest,
  sharedImport,
  snapshotOf,
  sourcesOf,
  unchangedSince,
} from "./bundle-inputs.ts";
import { compileModuleCss, cssFile, moduleCssFile, plainCssProblem } from "./ui-css.ts";

// Every import of effect or @usepico/kernel-api, including kernel-api's own imports of effect, resolves
// from the plugin's directory, so the bundle holds one copy of each.
const oneCopyFrom = (dir: string): Bun.BunPlugin => ({
  name: "one-copy-from-the-plugin",
  setup(build) {
    build.onResolve({ filter: sharedImport }, ({ path }) => ({ path: Bun.resolveSync(path, dir) }));
  },
});

const builtin = /^(?:node|bun):/u;

// A path in bun's messages and metafile is absolute or relative to the working directory.
const shownFrom = (dir: string) => (file: string) =>
  relative(realpathSync(dir), realpathSync(file));

const located = (show: (file: string) => string, message: unknown) =>
  message instanceof BuildMessage || message instanceof ResolveMessage
    ? `${message.position === null || message.position.line === 0 ? "" : `${show(message.position.file)}:${message.position.line}:${message.position.column}: `}${message.message}`
    : String(message);

// Bun's browser build replaces a module built into Node with an empty object or a polyfill, and leaves
// a URL import and an import() of a computed name out of the bundle, so the bundle would fail only
// when it runs. Bun's output names each module above its code in a "// <path>" comment, and keeps a
// "//!" comment of the source.
const outsideTheBundle = (
  show: (file: string) => string,
  code: string,
  inputs: Bun.BuildMetafile["inputs"],
) => {
  const imported = Object.entries(inputs)
    .filter(([file]) => !builtin.test(file))
    .flatMap(([file, { imports }]) =>
      imports
        .filter(({ path, external }) => external === true || builtin.test(path))
        .map(({ path, original }) => {
          const name = original ?? path;
          return `${show(file)} imports ${name}, ${isBuiltin(name) ? "which is built into Node; a browser has no such module" : "which bun build leaves out of the bundle"}`;
        }),
    );
  const ast = parse(code, { sourceType: "module" });
  const modules = (ast.comments ?? []).filter(
    (comment) => comment.type === "CommentLine" && Object.hasOwn(inputs, comment.value.slice(1)),
  );
  const computed: Array<string> = [];
  traverseFast(ast, (node) => {
    if (node.type !== "ImportExpression" || node.source.type === "StringLiteral") return;
    const module = modules
      .findLast((comment) => (comment.start ?? 0) < (node.start ?? 0))
      ?.value.slice(1);
    computed.push(
      `${module === undefined ? "dist/ui.js" : show(module)} calls import(${code.slice(node.source.start ?? 0, node.source.end ?? 0)}), which will not be bundled because its argument is not a string literal`,
    );
  });
  return [...new Set([...imported, ...computed])];
};

const entry = "dist/index.js";
const uiEntry = "dist/ui.js";
const stylesheetExport = "pico/ui/stylesheet";

interface Added {
  readonly path: string;
  readonly from: string;
}

// A package lists the files it needs beside its bundle through the module its package.json names in
// pico.files, whose files() maps each path in the version directory to the file to copy there.
const addedFiles = async (dir: string, pico: unknown): Promise<ReadonlyArray<Added>> => {
  const hook =
    typeof pico === "object" && pico !== null && "files" in pico ? pico.files : undefined;
  if (hook === undefined) return [];
  if (typeof hook !== "string") throw new Error(`${dir}/package.json: pico.files is not a path`);
  const { files } = await import(join(dir, hook));
  if (typeof files !== "function") throw new Error(`${join(dir, hook)} exports no files function`);
  const listed: unknown = await files({ platform: process.platform, arch: process.arch });
  if (typeof listed !== "object" || listed === null)
    throw new Error(`files() of ${join(dir, hook)} returned no map of paths to files`);
  return Object.entries(listed)
    .map(([path, from]) => {
      const inside = normalize(path);
      if (
        isAbsolute(path) ||
        inside.startsWith("..") ||
        inside === "package.json" ||
        inside.startsWith(normalize(`${dirname(entry)}/`))
      )
        throw new Error(
          `files() of ${join(dir, hook)} names ${path}, which the build owns or is outside the version directory`,
        );
      if (typeof from !== "string" || !existsSync(from))
        throw new Error(
          `files() of ${join(dir, hook)} maps ${path} to ${String(from)}, which does not exist`,
        );
      return { path: inside, from };
    })
    .toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

// The line of the first import statement or import() in source that names specifier.
const importLine = (file: string, source: string, specifier: string): number => {
  let line: number | undefined;
  traverseFast(
    parse(source, {
      sourceType: "module",
      plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
    }),
    (node) => {
      if (
        line === undefined &&
        (node.type === "ImportDeclaration" ||
          node.type === "ExportNamedDeclaration" ||
          node.type === "ExportAllDeclaration" ||
          node.type === "ImportExpression") &&
        node.source?.type === "StringLiteral" &&
        node.source.value === specifier
      )
        line = node.source.loc?.start.line;
    },
  );
  return line ?? 1;
};

// A ./ui export may import CSS Modules: each is checked, its classes scoped to the plugin, and its
// CSS kept in sheets by its real path. A plain .css import fails the build.
const moduleCss = (
  name: string,
  show: (file: string) => string,
  sheets: Map<string, string>,
): Bun.BunPlugin => ({
  name: "module-css",
  setup(build) {
    build.onResolve({ filter: cssFile }, async ({ path, importer }) => {
      if (moduleCssFile.test(path)) return undefined;
      const line = importLine(importer, await Bun.file(importer).text(), path);
      throw new Error(plainCssProblem(path, `${show(importer)}:${line}`));
    });
    build.onLoad({ filter: cssFile }, async ({ path }) => {
      const compiled = compileModuleCss(name, show(path), await Bun.file(path).text());
      if (Result.isFailure(compiled)) throw new Error(compiled.failure.join("\n  "));
      sheets.set(realpathSync(path), compiled.success.code);
      return {
        contents: `export default ${JSON.stringify(compiled.success.classes)};`,
        loader: "js",
      };
    });
  },
});

// The bundle's CSS, in the order bun placed the modules that import it, as a string the module
// exports under stylesheetExport for the window to insert.
const withStylesheet = (
  code: string,
  sheets: ReadonlyMap<string, string>,
  outputs: Bun.BuildMetafile["outputs"],
) => {
  const css = Object.values(outputs)
    .flatMap(({ inputs }) => Object.keys(inputs))
    .flatMap((input) => {
      const sheet = existsSync(input) ? sheets.get(realpathSync(input)) : undefined;
      return sheet === undefined ? [] : [sheet];
    })
    .join("");
  if (css === "") return code;
  const local = `stylesheet_${createHash("sha256").update(css).digest("hex").slice(0, 16)}`;
  return `${code}\nconst ${local} = ${JSON.stringify(css)};\nexport { ${local} as ${JSON.stringify(stylesheetExport)} };\n`;
};

const bundled = async (
  { name, dir }: { readonly name: string; readonly dir: string },
  main: string,
  target: "bun" | "browser",
  plugins: ReadonlyArray<Bun.BunPlugin>,
) => {
  const show = shownFrom(dir);
  const failed = (messages: ReadonlyArray<string>) =>
    new Error(
      `bundling ${relative(dir, main)} of ${name} failed:\n${messages.map((message) => `  ${message}`).join("\n")}`,
    );
  const sheets = new Map<string, string>();
  const build = await Bun.build({
    entrypoints: [main],
    target,
    format: "esm",
    metafile: true,
    plugins: [
      oneCopyFrom(dir),
      ...plugins,
      ...(target === "browser" ? [moduleCss(name, show, sheets)] : []),
    ],
  }).catch((error: unknown) => {
    throw error instanceof AggregateError
      ? failed(error.errors.map((message) => located(show, message)))
      : error;
  });
  const [bundle, ...rest] = build.outputs;
  if (bundle === undefined || rest.length > 0)
    throw new Error(`bundling ${dir} made ${build.outputs.length} files, not one`);
  if (target === "bun") return new Uint8Array(await bundle.arrayBuffer());
  const code = await bundle.text();
  const outside = outsideTheBundle(show, code, build.metafile?.inputs ?? {});
  if (outside.length > 0) throw failed(outside);
  return new TextEncoder().encode(withStylesheet(code, sheets, build.metafile?.outputs ?? {}));
};

// What package.json asks the build for: the entry to bundle, the front-end entry its ./ui export
// names if it has one, and the package.json to write beside them.
const planOf = (dir: string) => {
  const source = manifest(join(dir, "package.json"));
  const exported = source.exports;
  const main =
    typeof exported === "string"
      ? exported
      : typeof exported === "object" && exported !== null && "." in exported
        ? exported["."]
        : undefined;
  const ui =
    typeof exported === "object" && exported !== null && "./ui" in exported
      ? exported["./ui"]
      : undefined;
  if (typeof source.name !== "string") throw new Error(`${dir}/package.json has no name`);
  if (typeof main !== "string") throw new Error(`${dir}/package.json exports no "." entry`);
  if (ui !== undefined && typeof ui !== "string")
    throw new Error(`${dir}/package.json exports a "./ui" entry that is not a path`);
  const pico = { entry };
  const pkg = `${JSON.stringify({ name: source.name, type: "module", pico }, null, 2)}\n`;
  return {
    name: source.name,
    main: join(dir, main),
    ui: ui === undefined ? undefined : join(dir, ui),
    pkg,
    hook: source.pico,
  };
};

// A source that changes while bun builds would leave the bundle of the old one under the new one's
// version, so the build runs again until the sources read the same before and after it.
const builtStable = async (dir: string) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const { name, main, ui, pkg, hook } = planOf(dir);
    const sources = () =>
      [main, ...(ui === undefined ? [] : [ui])].flatMap((file) => sourcesOf(file, dir));
    const before = snapshotOf(sources(), dir);
    const { plugin, loaded, read } = loadRecorder();
    const code = await bundled({ name, dir }, main, "bun", [plugin]);
    const uiCode =
      ui === undefined ? undefined : await bundled({ name, dir }, ui, "browser", [plugin]);
    const added = await addedFiles(dir, hook);
    const after = snapshotOf([...sources(), ...loaded], dir);
    if (unchangedSince(before, read, after))
      return { pkg, code, uiCode, added, inputs: digestOf(after, dir) };
  }
  throw new Error(`${dir} changed each time it was built; build it again`);
};

// The package a file under node_modules belongs to, by name and version, which also name the files
// it loads at run time, such as lightningcss's native binding.
const packageOf = (file: string): string => {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const json = join(dir, "package.json");
    const { name, version } = existsSync(json) ? manifest(json) : {};
    if (typeof name === "string" && typeof version === "string") return `${name}@${version}`;
    if (dirname(dir) === dir) throw new Error(`${file} is in no package with a name and version`);
  }
};

// This script and every module it imports: those of this checkout by path from its root and content,
// and the packages under node_modules by name and version, so a copy anywhere gives the same digest.
const builderDigest = () => {
  const root = realpathSync(join(import.meta.dirname, ".."));
  const identities = new Set(
    sourcesOf(import.meta.filename, root).map((each) => {
      const file = realpathSync(each);
      return file.includes(`${sep}node_modules${sep}`)
        ? packageOf(file)
        : `${relative(root, file)}\0${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
    }),
  );
  return createHash("sha256")
    .update([...identities].toSorted().join("\0\0"))
    .digest("hex");
};

export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const { pkg, code, uiCode, added, inputs } = await builtStable(dir);
  // The version names what the bundle is built from: bun, the code that builds it, the sources, the
  // package.json files and configs bun compiles them with, and the files beside it with their modes.
  const hash = createHash("sha256")
    .update(`${Bun.version}\0`)
    .update(builderDigest())
    .update(pkg)
    .update(inputs);
  for (const { path, from } of added)
    hash.update(`\0${path}\0${statSync(from).mode & 0o777}\0`).update(readFileSync(from));
  const version = hash.digest("hex");
  const versionDir = join(resolve(out), version.slice(0, 12));
  if (!existsSync(versionDir)) {
    mkdirSync(resolve(out), { recursive: true });
    const temp = mkdtempSync(join(resolve(out), ".build-"));
    mkdirSync(join(temp, dirname(entry)));
    writeFileSync(join(temp, entry), code);
    if (uiCode !== undefined) writeFileSync(join(temp, uiEntry), uiCode);
    writeFileSync(join(temp, "package.json"), pkg);
    for (const { path, from } of added) {
      mkdirSync(dirname(join(temp, path)), { recursive: true });
      copyFileSync(from, join(temp, path));
    }
    renameSync(temp, versionDir);
  }
  return { version: version.slice(0, 12), dir: versionDir };
};

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" } },
  });
  const [packageDir, ...extra] = positionals;
  if (packageDir === undefined || extra.length > 0 || values.out === undefined) {
    console.error("usage: bun scripts/build-plugin.ts <package-dir> --out <dir>");
    process.exit(64);
  }
  console.log((await buildPlugin(packageDir, values.out)).version);
}
