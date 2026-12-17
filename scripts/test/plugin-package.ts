import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";

export const repo = join(import.meta.dirname, "..", "..");
export const fixtures = join(repo, "packages", "host", "test", "fixtures");

export const roots: string[] = [];

export const out = () => {
  const root = mkdtempSync(join(tmpdir(), "build-plugin-"));
  roots.push(root);
  return root;
};

// A plugin package in a temporary directory whose @usepico packages are this repo's, as is its effect
// unless the caller names another copy.
export const tempPackage = (
  files: Record<string, string>,
  effect = join(repo, "node_modules", "effect"),
) => {
  const dir = out();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(join(dir, "node_modules", "@usepico"), { recursive: true });
  symlinkSync(effect, join(dir, "node_modules", "effect"));
  for (const name of ["kernel-api", "ui-api"])
    symlinkSync(join(repo, "packages", name), join(dir, "node_modules", "@usepico", name));
  return dir;
};

export const devfix = (device: string, more: Record<string, string> = {}) =>
  tempPackage({
    "package.json": JSON.stringify({
      name: "@acme/devfix",
      exports: { ".": "./src/index.ts", "./device": "./src/device.ts" },
    }),
    "src/index.ts": 'export default "devfix";\n',
    "src/device.ts": device,
    ...more,
  });

export const search = [
  'import * as Schema from "effect/Schema";',
  'import { DeviceTree } from "@usepico/ui-api";',
  "const Props = Schema.Struct({ query: Schema.String });",
  "export const Search = (props: unknown) => {",
  "  const { query } = Schema.decodeUnknownSync(Props)(props);",
  '  return Schema.decodeUnknownSync(DeviceTree)({ t: "Text", c: [`results for ${query}`] });',
  "};",
  "",
].join("\n");

// Evaluates a device bundle the way a client shell does, in a fresh realm that has no require,
// process or Bun. Effect constructs a TextEncoder and a TextDecoder as it loads, which browsers
// define and a fresh realm lacks.
export const evaluated = (code: string) =>
  runInNewContext(
    'const module = { exports: {} }; new Function("module", "exports", code)(module, module.exports); module;',
    { code, TextEncoder, TextDecoder },
  ) as { readonly exports: Record<string, unknown> };
