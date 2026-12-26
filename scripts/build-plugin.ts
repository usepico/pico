import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "@babel/parser";
import { traverseFast } from "@babel/types";
import { effectImport, effectOfTheWindow } from "../plugins/ui/page/scripts/shared-effect.ts";
import { moduleCss, withStylesheet } from "./bundle/ui-css-bundle.ts";

const sharedImport = /^(?:effect|@usepico\/kernel-api)(?:\/|$)/u;

export const manifest = (
  file: string,
): { readonly name?: unknown; readonly [key: string]: unknown } =>
  JSON.parse(readFileSync(file, "utf8"));

// Every import of effect or @usepico/kernel-api, including kernel-api's own imports of effect, resolves
// from the plugin's directory, so the bundle holds one copy of each. A browser bundle leaves effect to
// the window.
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
// a URL import, a require() of effect and an import() of a computed name out of the bundle, so the
// bundle would fail only when it runs. Bun's output names each module above its code in a "// <path>"
// comment, and keeps a "//!" comment of the source.
const outsideTheBundle = (
  show: (file: string) => string,
  code: string,
  inputs: Bun.BuildMetafile["inputs"],
) => {
  const imported = Object.entries(inputs)
    .filter(([file]) => !builtin.test(file))
    .flatMap(([file, { imports }]) =>
      imports
        .filter(
          ({ path, kind, external }) =>
            (external === true && (kind === "require-call" || !effectImport.test(path))) ||
            builtin.test(path),
        )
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

const bundled = async (
  { name, dir }: { readonly name: string; readonly dir: string },
  main: string,
  target: "bun" | "browser",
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
    // Without this define, bun build writes its own process's NODE_ENV into the bundle.
    ...(target === "bun" ? { define: { "process.env.NODE_ENV": "process.env.NODE_ENV" } } : {}),
    plugins: [
      ...(target === "browser" ? [effectOfTheWindow(dir)] : []),
      oneCopyFrom(dir),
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
  };
};

// The front end a package's ./ui export names, as one browser module.
export const buildUi = async (packageDir: string) => {
  const dir = resolve(packageDir);
  const { name, ui } = planOf(dir);
  if (ui === undefined) throw new Error(`${dir}/package.json exports no "./ui" entry`);
  return bundled({ name, dir }, ui, "browser");
};

// Builds a package into <out>/<version>/, which its content names.
export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const { name, main, ui, pkg } = planOf(dir);
  const code = await bundled({ name, dir }, main, "bun");
  const uiCode = ui === undefined ? undefined : await bundled({ name, dir }, ui, "browser");
  const hash = createHash("sha256").update(pkg).update(code);
  if (uiCode !== undefined) hash.update("\0").update(uiCode);
  const version = hash.digest("hex").slice(0, 12);
  const versionDir = join(resolve(out), version);
  if (!existsSync(versionDir)) {
    mkdirSync(resolve(out), { recursive: true });
    const temp = mkdtempSync(join(resolve(out), ".build-"));
    mkdirSync(join(temp, dirname(entry)));
    writeFileSync(join(temp, entry), code);
    if (uiCode !== undefined) writeFileSync(join(temp, uiEntry), uiCode);
    writeFileSync(join(temp, "package.json"), pkg);
    renameSync(temp, versionDir);
  }
  return { version, dir: versionDir };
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
