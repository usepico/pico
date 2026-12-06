import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { NotRunning } from "./not-running.ts";

const Token = Schema.String.check(
  Schema.isPattern(/^[\w-]{43}$/u, {
    message: "Expected the 43 base64url characters of a token",
  }),
);

export const DaemonFile = Schema.Struct({
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  token: Token,
  protocolVersion: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type DaemonFile = typeof DaemonFile.Type;

export const daemonFileIn = (path: Path.Path, home: string) =>
  path.join(path.resolve(home), "state", "daemon.json");

const parsed = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const decoded = Schema.decodeUnknownEffect(DaemonFile);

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

export const readDaemonFile = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = daemonFileIn(yield* Path.Path, home);
    const damaged = (problem: string) =>
      new NotRunning({ reason: { _tag: "DamagedDaemonFile", file, problem } });
    const bytes = yield* fs.readFile(file).pipe(
      Effect.mapError((error) =>
        error.reason._tag === "NotFound"
          ? new NotRunning({ reason: { _tag: "NoDaemonFile", file } })
          : new NotRunning({
              reason: {
                _tag: "UnreadableDaemonFile",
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
    const json = yield* parsed(text).pipe(Effect.mapError(() => damaged("it is not JSON")));
    return yield* decoded(json).pipe(Effect.mapError((error) => damaged(problemOf(error))));
  });
