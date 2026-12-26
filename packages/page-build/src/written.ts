import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { type Bundle, entryOf } from "./bundle.ts";
import { Page } from "./page.ts";
import type { Request } from "./request.ts";
import type { Shell } from "./shell.ts";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

const types: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // The database worker compiles its wasm only from this type.
  ".wasm": "application/wasm",
};

const idFrom = (hash: Bun.CryptoHasher) => hash.digest("hex").slice(0, 12);

// Names each plugin's module by what went into it and not by its bytes: Bun orders some modules
// differently from one build to the next, which would reload every window at every start.
const idsOf = (request: Request, { read }: Bundle) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const ids = new Map<string, string>();
    for (const { package: pkg, dir } of request.plugins) {
      const hash = new Bun.CryptoHasher("sha256").update(`${request.version}\0${pkg}`);
      const files = (read.get(pkg) ?? []).map((file) => [path.relative(dir, file), file] as const);
      for (const [name, file] of files.toSorted(([a], [b]) => (a < b ? -1 : 1)))
        hash.update(`\0${name}\0${sha256(yield* fs.readFile(file))}`);
      ids.set(pkg, idFrom(hash));
    }
    return ids;
  });

// Writes the page of request.plugins into <out>/page and answers its id.
export const written = (request: Request, shell: Shell, bundle: Bundle) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const ids = yield* idsOf(request, bundle);
    const id = idFrom(
      new Bun.CryptoHasher("sha256").update(
        [request.version, ...[...ids.values()].toSorted()].join("\0"),
      ),
    );
    const html = yield* Effect.promise(() =>
      shell.html({
        id,
        plugins: request.plugins.map(({ package: pkg }) => ({
          package: pkg,
          entry: entryOf(pkg),
          id: ids.get(pkg) ?? "",
        })),
      }),
    );
    const files = [
      { path: "index.html", bytes: new TextEncoder().encode(html) },
      ...bundle.files,
      ...(yield* Effect.forEach(Object.entries(shell.files), ([name, from]) =>
        Effect.map(fs.readFile(from), (bytes) => ({ path: name, bytes })),
      )),
    ];
    const dir = path.join(request.out, "page", "desktop");
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* Effect.forEach(files, (file) => fs.writeFile(path.join(dir, file.path), file.bytes), {
      concurrency: "unbounded",
      discard: true,
    });
    const page = yield* Schema.encodeEffect(Page)({
      id,
      version: request.version,
      shells: {
        desktop: files.map((file) => ({
          path: file.path,
          sha256: sha256(file.bytes),
          size: file.bytes.length,
          type: types[path.extname(file.path)] ?? "application/octet-stream",
        })),
      },
    });
    yield* fs.writeFileString(path.join(request.out, "page", "page.json"), page);
    return id;
  });
