import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { type Bundle, entryOf } from "./bundle.ts";
import { Page, type ShellName } from "./page.ts";
import type { Request } from "./request.ts";
import { sha256 } from "./sha256.ts";
import type { Shell } from "./shell.ts";

const types: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // A browser starts a module worker only from a JavaScript type.
  ".mjs": "text/javascript; charset=utf-8",
  // The database worker compiles its wasm only from this type.
  ".wasm": "application/wasm",
};

const idFrom = (hash: Bun.CryptoHasher) => hash.digest("hex").slice(0, 12);

// Names each plugin's module by what went into it and not by its bytes: Bun orders some modules
// differently from one build to the next, which would reload every window at every start.
const idsOf = ({ plugins, version }: Request, { madeOf }: Bundle) =>
  new Map(
    plugins.map(({ package: pkg }) => [
      pkg,
      idFrom(
        new Bun.CryptoHasher("sha256").update([version, pkg, madeOf.get(pkg) ?? ""].join("\0")),
      ),
    ]),
  );

export interface Built {
  readonly shells: Readonly<Record<ShellName, Shell>>;
  readonly bundle: Bundle;
}

// Writes the page of request.plugins into <out>/page and answers its id. The id covers the plugin ids of
// both shells, which one build made.
export const written = (request: Request, built: Built) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const ids = idsOf(request, built.bundle);
    const id = idFrom(
      new Bun.CryptoHasher("sha256").update(
        [request.version, ...[...ids.values()].toSorted()].join("\0"),
      ),
    );
    const shellFiles = (name: ShellName) =>
      Effect.gen(function* () {
        const shell = built.shells[name];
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
        const read = (entries: ReadonlyArray<readonly [string, string | Uint8Array]>) =>
          Effect.forEach(entries, ([file, source]) =>
            Effect.map(
              typeof source === "string" ? fs.readFile(source) : Effect.succeed(source),
              (bytes) => ({ path: file, bytes }),
            ),
          );
        const own = [
          { path: "index.html", bytes: new TextEncoder().encode(html) },
          ...(built.bundle.shells[name] ?? []),
          ...(yield* read(Object.entries(shell.files))),
        ];
        const code = yield* read(Object.entries(shell.code ?? {}));
        const files = [...own, ...code];
        const dir = path.join(request.out, "page", name);
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* Effect.forEach(
          files,
          (file) => fs.writeFile(path.join(dir, file.path), file.bytes),
          {
            concurrency: "unbounded",
            discard: true,
          },
        );
        const listed = (each: typeof files) =>
          each.map((file) => ({
            path: file.path,
            sha256: sha256(file.bytes),
            size: file.bytes.length,
            type: types[path.extname(file.path)] ?? "application/octet-stream",
          }));
        return { own: listed(own), code: listed(code) };
      });
    const desktop = yield* shellFiles("desktop");
    const phone = yield* shellFiles("phone");
    const page = yield* Schema.encodeEffect(Page)({
      id,
      version: request.version,
      shells: { desktop: desktop.own, phone: phone.own },
      code: { desktop: desktop.code, phone: phone.code },
    });
    yield* fs.writeFileString(path.join(request.out, "page", "page.json"), page);
    return id;
  });
