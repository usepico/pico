import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const using = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  FileSystem.FileSystem.use(use).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// The text of every file under dir, by its path in it. Bytes that are not text are kept as Latin-1.
export const filesIn = (dir: string) =>
  using((fs) =>
    Effect.gen(function* () {
      const files: Record<string, string> = {};
      for (const path of yield* fs.readDirectory(dir, { recursive: true }))
        if ((yield* fs.stat(`${dir}/${path}`)).type === "File")
          files[path] = Buffer.from(yield* fs.readFile(`${dir}/${path}`)).toString("latin1");
      return files;
    }),
  );

export const modeOf = (path: string) =>
  using((fs) => Effect.map(fs.stat(path), ({ mode }) => mode & 0o777));

export const writeFile = (path: string, text: string) =>
  using((fs) => fs.writeFileString(path, text));

export const makeDirectory = (path: string) =>
  using((fs) => fs.makeDirectory(path, { recursive: true }));

export const removeFile = (path: string) => using((fs) => fs.remove(path));

export const chmod = (path: string, mode: number) => using((fs) => fs.chmod(path, mode));

const strings = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Int]))),
);

// The keys, the route secret and the token that pico/devices, pico/relay and pico/server keep in their files.
export const secretsIn = (root: string) =>
  Effect.gen(function* () {
    const files = yield* filesIn(root);
    const identity = yield* strings(files["devices/identity.json"]);
    const route = yield* strings(files["relay/route-secret.json"]);
    const { token } = yield* strings(files["server/server.json"]);
    return {
      publicKey: String(identity["publicKey"]),
      secretKey: String(identity["secretKey"]),
      routeSecret: String(route["routeSecret"]),
      serverToken: String(token),
    };
  }).pipe(Effect.orDie);
