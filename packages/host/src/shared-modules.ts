import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const sharedPackages = ["effect", "@pico/plugin-api"];

const Manifest = Schema.fromJsonString(
  Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) }),
);

const resolved = (specifier: string, from: string): string | undefined => {
  try {
    return Bun.resolveSync(specifier, from);
  } catch {
    return undefined;
  }
};

const packageDir = (name: string, from: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entry = resolved(name, from);
    if (entry === undefined) return yield* Effect.die(new Error(`the host cannot resolve ${name}`));
    let dir = path.dirname(entry);
    while (!(yield* fs.exists(path.join(dir, "package.json")))) {
      const parent = path.dirname(dir);
      if (parent === dir) return yield* Effect.die(new Error(`${name} has no package.json`));
      dir = parent;
    }
    return dir;
  });

const matching = (dir: string, target: string): ReadonlyArray<string> => {
  const [prefix = "", suffix = ""] = target.replace(/^\.\//u, "").split("*");
  return [...new Bun.Glob(`${prefix}**/*${suffix}`).scanSync({ cwd: dir })].map((file) =>
    file.slice(prefix.length, file.length - suffix.length),
  );
};

const subpathsOf = (dir: string, exports: Readonly<Record<string, unknown>>) =>
  Object.entries(exports).flatMap(([key, target]) =>
    !key.includes("*")
      ? [key]
      : typeof target === "string"
        ? matching(dir, target).map((star) => key.replace("*", star))
        : [],
  );

const exportsOf = (name: string, from: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* packageDir(name, from);
    const { exports } = yield* Schema.decodeEffect(Manifest)(
      yield* fs.readFileString(path.join(dir, "package.json")),
    );
    return subpathsOf(dir, exports).flatMap((subpath) => {
      const specifier = `${name}${subpath.slice(1)}`;
      const file = resolved(specifier, from);
      return file === undefined ? [] : [[specifier, file] as const];
    });
  });

let shared = false;

export const shareModules = Effect.gen(function* () {
  if (shared) return;
  const from = import.meta.dirname;
  const table = (yield* Effect.forEach(sharedPackages, (name) => exportsOf(name, from))).flat();
  if (shared) return;
  shared = true;
  Bun.plugin({
    name: "pico-shared-modules",
    setup: (build) => {
      for (const [specifier, file] of table)
        build.module(specifier, async () => ({ exports: await import(file), loader: "object" }));
    },
  });
});
