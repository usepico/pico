// A package registry on localhost, for a test of `usepico plugins install` that must not use the network.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

interface Served {
  readonly version: string;
  // The scripts of its package.json, which bun runs only for a package it trusts.
  readonly scripts?: Readonly<Record<string, string>>;
}

const tarball = (dir: string, name: string, { version, scripts }: Served) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = `${dir}/${name}-${version}`;
    yield* fs.makeDirectory(`${root}/package`, { recursive: true });
    yield* fs.writeFileString(
      `${root}/package/package.json`,
      json({ name, version, type: "module", exports: "./index.js", scripts }),
    );
    yield* fs.writeFileString(`${root}/package/index.js`, `export default "${name}@${version}";\n`);
    const file = `${root}.tgz`;
    const tar = Bun.spawnSync(["tar", "czf", file, "-C", root, "package"]);
    if (tar.exitCode !== 0) return yield* Effect.die(`tar failed: ${tar.stderr.toString()}`);
    return Bun.file(file);
  });

// Serves each package at the version it is given. Any other package is a 404, as npm has none of that name.
export const registry = (packages: Readonly<Record<string, Served>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "pico-registry-" });
    const files = new Map<string, Bun.BunFile>();
    for (const [name, served] of Object.entries(packages))
      files.set(name, yield* tarball(dir, name, served));
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: async (request) => {
            const { origin, pathname } = new URL(request.url);
            const path = pathname.slice(1);
            const [, name = "", version = ""] = /^t\/(.+)-(\d[^-]*)\.tgz$/u.exec(path) ?? [];
            const archive = files.get(name);
            if (archive !== undefined && packages[name]?.version === version)
              return new Response(archive);
            const served = packages[path];
            const meta = files.get(path);
            if (served === undefined || meta === undefined)
              return new Response("{}", { status: 404 });
            const integrity = new Bun.CryptoHasher("sha512")
              .update(await meta.bytes())
              .digest("base64");
            return Response.json({
              name: path,
              "dist-tags": { latest: served.version },
              versions: {
                [served.version]: {
                  name: path,
                  version: served.version,
                  scripts: served.scripts,
                  hasInstallScript: served.scripts === undefined ? undefined : true,
                  dist: {
                    tarball: `${origin}/t/${path}-${served.version}.tgz`,
                    integrity: `sha512-${integrity}`,
                  },
                },
              },
            });
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    );
    return `http://127.0.0.1:${server.port}/`;
  }).pipe(Effect.provide(BunFileSystem.layer));
