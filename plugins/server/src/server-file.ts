import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { NotRunning } from "./not-running.ts";

const Token = Schema.String.check(
  Schema.isPattern(/^[\w-]{43}$/u, {
    message: "Expected the 43 base64url characters of a token",
  }),
);

export const Endpoint = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  token: Token,
});
export type Endpoint = typeof Endpoint.Type;

const json = Schema.fromJsonString(Endpoint);

const serverFileIn = (dataDir: string) => `${dataDir}/server.json`;

const parsed = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const decoded = Schema.decodeUnknownEffect(Endpoint);

const issues = SchemaIssue.makeFormatterStandardSchemaV1();

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const keyOf = (segment: PropertyKey | { readonly key: PropertyKey }) =>
  String(typeof segment === "object" ? segment.key : segment);

const problemOf = (error: Schema.SchemaError) =>
  issues(error.issue)
    .issues.map(({ path = [], message }) => [...path.map(keyOf), lowerFirst(message)].join(": "))
    .join("; ");

const isSystemError = Schema.is(Schema.Struct({ code: Schema.String }));

const utf8 = new TextDecoder("utf-8", { fatal: true });

export const readEndpoint = (dataDir: string): Effect.Effect<Endpoint, NotRunning> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = serverFileIn(dataDir);
    const damaged = (problem: string) =>
      new NotRunning({ reason: { _tag: "DamagedServerFile", file, problem } });
    const bytes = yield* fs.readFile(file).pipe(
      Effect.mapError((error) =>
        error.reason._tag === "NotFound"
          ? new NotRunning({ reason: { _tag: "NoServerFile", file } })
          : new NotRunning({
              reason: {
                _tag: "UnreadableServerFile",
                file,
                code: isSystemError(error.reason.cause)
                  ? error.reason.cause.code
                  : error.reason._tag,
              },
            }),
      ),
    );
    const text = yield* Effect.try({
      try: () => utf8.decode(bytes),
      catch: () => damaged("it is not UTF-8"),
    });
    if (text.trim() === "") return yield* damaged("it is empty");
    const value = yield* parsed(text).pipe(Effect.mapError(() => damaged("it is not JSON")));
    return yield* decoded(value).pipe(Effect.mapError((error) => damaged(problemOf(error))));
  }).pipe(Effect.provide(BunFileSystem.layer));

export const writeServerFile = (dataDir: string, endpoint: Endpoint) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = serverFileIn(dataDir);
    const suffix = Base64Url.encode(
      yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(8)),
    );
    const temp = `${dataDir}/.server.json.${suffix}`;
    yield* fs.writeFileString(temp, yield* Schema.encodeEffect(json)(endpoint), {
      flag: "wx",
      mode: 0o600,
    });
    yield* fs.chmod(temp, 0o600).pipe(
      Effect.andThen(fs.rename(temp, file)),
      Effect.onError(() => Effect.ignore(fs.remove(temp))),
    );
  }).pipe(Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]));

export const removeServerFile = (dataDir: string, token: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const written = yield* readEndpoint(dataDir);
    if (written.token !== token) return;
    yield* fs.remove(serverFileIn(dataDir));
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.ignore({ log: true }));
