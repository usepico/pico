import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Unavailable } from "./exit-code.ts";
import { SupervisorStatus } from "./supervisor-status.ts";

const SupervisorToken = Schema.String.pipe(Schema.brand("SupervisorToken"));
export type SupervisorToken = typeof SupervisorToken.Type;

const ControlFile = Schema.Struct({ port: Schema.Int, token: SupervisorToken, pid: Schema.Int });
const Restarting = Schema.Struct({ launch: Schema.Int });
const Refusal = Schema.Struct({
  error: Schema.String,
  reason: Schema.optional(Schema.Literal("stopping")),
});

// Bun's fetch goes through the proxy that HTTP_PROXY or ALL_PROXY names unless proxy is false.
const localOnly: BunFetchRequestInit = { redirect: "manual", proxy: false };

const decodedControl = Schema.decodeUnknownEffect(Schema.fromJsonString(ControlFile));
const decodedStatus = Schema.decodeUnknownEffect(SupervisorStatus);
const decodedRestart = Schema.decodeUnknownEffect(Restarting);
const decodedRefusal = Schema.decodeUnknownEffect(Refusal);

class NoAnswer extends Schema.TaggedError<NoAnswer, { readonly brand: unique symbol }>()(
  "NoAnswer",
  { why: Schema.String },
) {}

class Stopping extends Schema.TaggedError<Stopping, { readonly brand: unique symbol }>()(
  "Stopping",
  { why: Schema.String },
) {}

export class NoSupervisor extends Schema.TaggedError<
  NoSupervisor,
  { readonly brand: unique symbol }
>()("NoSupervisor", {
  message: Schema.String,
  reason: Schema.Literals(["NoAnswer", "Stopping"]),
}) {}

const controlFile = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(home, "state", "supervisor", "control.json");
    const text = yield* fs.readFileString(file).pipe(
      Effect.mapError(
        (error) =>
          new NoAnswer({
            why: error.reason._tag === "NotFound" ? `there is no ${file}` : `cannot read ${file}`,
          }),
      ),
    );
    return yield* decodedControl(text).pipe(
      Effect.mapError(() => new NoAnswer({ why: `${file} is not a supervisor's control file` })),
    );
  });

const answered = (home: string, method: "GET" | "POST", route: string, expected: number) =>
  Effect.gen(function* () {
    const { port, token } = yield* controlFile(home);
    const client = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.make(method)(`http://127.0.0.1:${port}${route}`).pipe(
      HttpClientRequest.bearerToken(token),
    );
    const response = yield* client
      .execute(request)
      .pipe(Effect.mapError(() => new NoAnswer({ why: `nothing answers on port ${port}` })));
    if (response.status === 401)
      return yield* new NoAnswer({ why: `the program on port ${port} refused the token` });
    if (response.status !== expected) {
      const refusal = yield* Effect.option(Effect.flatMap(response.json, decodedRefusal));
      const why = `the program on port ${port} answered ${response.status}${Option.match(refusal, {
        onNone: () => "",
        onSome: ({ error }) => `: ${error}`,
      })}`;
      return yield* Option.exists(refusal, ({ reason }) => reason === "stopping")
        ? new Stopping({ why })
        : new NoAnswer({ why });
    }
    const body = yield* response.json.pipe(
      Effect.mapError(() => new NoAnswer({ why: `the program on port ${port} answered no JSON` })),
    );
    return { token, body };
  }).pipe(
    Effect.timeoutOrElse({
      duration: "3 seconds",
      orElse: () => Effect.fail(new NoAnswer({ why: "no answer within 3s" })),
    }),
    Effect.provideService(FetchHttpClient.RequestInit, localOnly),
    Effect.provide(FetchHttpClient.layer),
  );

const decodedBy =
  <A, E>(decode: (body: unknown) => Effect.Effect<A, E>) =>
  (body: unknown) =>
    decode(body).pipe(
      Effect.mapError(() => new NoAnswer({ why: "the answer is not a supervisor's" })),
    );

export const noSupervisor = (home: string, { _tag, why }: NoAnswer | Stopping) =>
  new NoSupervisor({ message: `no supervisor answers on ${home}: ${why}`, reason: _tag });

const unanswered = (home: string) =>
  Effect.mapError((error: NoAnswer | Stopping) => noSupervisor(home, error));

export const unavailable = ({ message }: NoSupervisor) => new Unavailable({ message });

const askedSupervisor = (home: string) =>
  answered(home, "GET", "/status", 200).pipe(
    Effect.flatMap(({ token, body }) =>
      Effect.map(decodedBy(decodedStatus)(body), (status) => ({ token, status })),
    ),
  );

export const askedStatus = (home: string) =>
  Effect.map(askedSupervisor(home), ({ status }) => status);

export const supervisorStatus = (home: string) => askedStatus(home).pipe(unanswered(home));

export const supervisorAnswer = (home: string) => askedSupervisor(home).pipe(unanswered(home));

export const requestRestart = (home: string) =>
  answered(home, "POST", "/restart", 202).pipe(
    Effect.flatMap(({ token, body }) =>
      Effect.map(decodedBy(decodedRestart)(body), ({ launch }) => ({ token, launch })),
    ),
    unanswered(home),
  );
