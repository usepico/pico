import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import { incompatibility } from "./compat.ts";
import { hostVersions } from "./host-versions.ts";
import { messageOf } from "./issue-message.ts";
import { parsedJson } from "./parsed-json.ts";

const windowsDevices = ["con", "prn", "aux", "nul"];

// The launcher's rule for version names (packages/launcher/src/launch_json.rs), so a name in
// plugins.json stays one directory under plugins/<package>/ on every platform.
export const versionNameError = (name: string): string | undefined => {
  const stem = name.split(".")[0] ?? name;
  if (name === "") return "it is empty";
  if (!/^[a-z0-9._+-]+$/u.test(name)) return "it may use only a-z, 0-9, '.', '_', '+' and '-'";
  if (name.endsWith(".")) return "it may not end with '.'";
  if (windowsDevices.includes(stem) || /^(?:com|lpt)[0-9]$/u.test(stem))
    return `${stem} is a Windows device name`;
  return undefined;
};

const Version = Schema.String.check(
  Schema.isPattern(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$/u, {
    expected: "a version such as 1.2.3",
  }),
);

const Manifest = Schema.Struct({
  name: Schema.String,
  pico: Schema.Struct({ entry: Schema.String, kernelApi: Version, effect: Version }),
});

const outside = (entry: string) =>
  entry === "" || entry.startsWith("/") || entry.includes("\\") || entry.split("/").includes("..");

// The entry module of version of package, installed under home, that this pico can load.
export const located = (home: string, pkg: string, version: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${home}/plugins/${pkg}/${version}`;
    const file = `${dir}/package.json`;
    const missing = (what: string) => (error: PlatformError.PlatformError) =>
      error.reason._tag === "NotFound" ? what : `${file}: ${error.message}`;
    yield* fs.stat(dir).pipe(Effect.mapError(missing(`not installed: ${dir} does not exist`)));
    const text = yield* fs
      .readFileString(file)
      .pipe(Effect.mapError(missing(`${file} does not exist`)));
    const json = parsedJson(text);
    if (Result.isFailure(json)) return yield* Effect.fail(`${file}: ${json.failure}`);
    const manifest = SchemaParser.decodeUnknownResult(Manifest, { errors: "all" })(json.success);
    if (Result.isFailure(manifest))
      return yield* Effect.fail(`${file}: ${messageOf(manifest.failure)}`);
    const { name, pico } = manifest.success;
    if (name !== pkg) return yield* Effect.fail(`${file} names the package ${name}, not ${pkg}`);
    if (outside(pico.entry))
      return yield* Effect.fail(`${file}: pico.entry ${pico.entry} is outside ${dir}`);
    const incompatible = incompatibility(pico, hostVersions);
    if (incompatible !== undefined) return yield* Effect.fail(incompatible);
    return `${dir}/${pico.entry}`;
  });
