import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ReadBlob } from "@usepico/release-blob";
import { ExitCode, failWith } from "../lifecycle/target.ts";

const updateUrlVariable = "PICO_UPDATE_URL";
const defaultUpdateUrl = "https://github.com/usepico/pico/releases/download";

// YYYY.MMDD.N, as scripts/release/published.ts writes it. The pointer's text goes into paths and URLs only after it
// matches.
export const versionPattern = /^\d{4}\.[1-9]\d{2,3}\.(?:0|[1-9]\d*)$/u;

const partsOf = (version: string) => version.split(".").map(Number);

export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [partsOf(a), partsOf(b)];
  for (const [index, part] of left.entries()) {
    const other = right[index] ?? 0;
    if (part !== other) return part - other;
  }
  return 0;
};

// A connection that sends nothing for this long is an error.
const idleTimeout = Duration.seconds(60);

// The target of a release asset: `<darwin|windows|linux|...>-<arch>`. A version without an asset for it answers 404.
const platformOf = (platform: string, arch: string) =>
  `${platform === "win32" ? "windows" : platform}-${arch}`;

export class FetchFailed extends Data.TaggedError("FetchFailed")<{
  readonly kind: "network" | "idle" | "status";
  readonly message: string;
  readonly status: number;
}> {}

const failedFetch = (kind: FetchFailed["kind"], message: string, status = 0) =>
  new FetchFailed({ kind, message, status });

// The transport's own words: the cause of an HttpClientError's reason, else its message.
export const causeText = (error: unknown): string => {
  const reason =
    typeof error === "object" && error !== null && "reason" in error ? error.reason : error;
  const cause =
    typeof reason === "object" && reason !== null && "cause" in reason ? reason.cause : undefined;
  const text =
    cause instanceof Error ? cause.message : error instanceof Error ? error.message : String(error);
  return text.replace(/\s*For more information, pass `verbose: true`.*$/su, "");
};

const asFetchFailed = (url: string) => (error: unknown) =>
  error instanceof FetchFailed
    ? error
    : failedFetch("network", `could not reach ${url}: ${causeText(error)}`);

interface Fetched {
  readonly status: number;
  readonly contentRange: string | undefined;
  readonly bytes: Uint8Array;
}

// A gap of `idle` between two chunks of the body, or before the first, ends the request with an error.
const fetchBytes = (options: {
  readonly url: string;
  readonly range?: { readonly offset: number; readonly length: number };
  readonly idle?: Duration.Input;
  readonly onBytes?: (count: number) => void;
  readonly limit?: number;
  readonly refuse?: (reply: {
    readonly status: number;
    readonly contentRange: string | undefined;
  }) => FetchFailed | undefined;
}) => {
  const { url, range, onBytes, refuse, limit } = options;
  const idle = options.idle ?? idleTimeout;
  const idled = () =>
    failedFetch(
      "idle",
      `${url} sent nothing for ${Duration.format(Duration.fromInputUnsafe(idle))}`,
    );
  return Effect.gen(function* () {
    const client = HttpClient.withScope(yield* HttpClient.HttpClient);
    const response = yield* client
      .execute(
        HttpClientRequest.get(
          url,
          range === undefined
            ? {}
            : { headers: { range: `bytes=${range.offset}-${range.offset + range.length - 1}` } },
        ),
      )
      .pipe(
        Effect.timeoutOrElse({ duration: idle, orElse: () => Effect.fail(idled()) }),
        Effect.mapError(asFetchFailed(url)),
      );
    if (response.status < 200 || response.status >= 300)
      return yield* failedFetch("status", `${url} answered ${response.status}`, response.status);
    const contentRange = response.headers["content-range"];
    const refused = refuse?.({ status: response.status, contentRange });
    if (refused !== undefined) return yield* refused;
    const chunks: Uint8Array[] = [];
    let total = 0;
    yield* response.stream.pipe(
      Stream.timeoutOrElse({ duration: idle, orElse: () => Stream.fail(idled()) }),
      Stream.runForEach((chunk) => {
        chunks.push(chunk);
        total += chunk.length;
        onBytes?.(chunk.length);
        return limit !== undefined && total > limit
          ? failedFetch("network", `${url} sent more than the ${limit} bytes asked for`)
          : Effect.void;
      }),
      Effect.mapError(asFetchFailed(url)),
    );
    return {
      status: response.status,
      contentRange,
      bytes: new Uint8Array(Bun.concatArrayBuffers(chunks)),
    } satisfies Fetched;
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );
};

// A reply that is not 206 for exactly the bytes asked for is an error before its body is read, since a server that
// ignores the range would send the whole blob.
export const readRange = (url: string, onBytes: (count: number) => void, idle?: Duration.Input) =>
  Effect.gen(function* () {
    const read = (offset: number, length: number) =>
      Effect.gen(function* () {
        const last = offset + length - 1;
        const { bytes } = yield* fetchBytes({
          url,
          range: { offset, length },
          onBytes,
          limit: length,
          refuse: ({ status, contentRange }) =>
            status !== 206
              ? failedFetch(
                  "status",
                  `${url} answered ${status} to a request for bytes ${offset}-${last}, not 206, so the server does not serve ranges`,
                  status,
                )
              : contentRange === undefined ||
                  !new RegExp(`^bytes ${offset}-${last}/`, "u").test(contentRange)
                ? failedFetch(
                    "status",
                    `${url} answered with ${contentRange ?? "no content range"} to a request for bytes ${offset}-${last}`,
                    status,
                  )
                : undefined,
          ...(idle === undefined ? {} : { idle }),
        });
        if (bytes.length !== length)
          return yield* failedFetch(
            "network",
            `${url} sent ${bytes.length} bytes for a request for ${length}`,
          );
        return bytes;
      });
    const context = yield* Effect.context();
    const run = Effect.runPromiseExitWith(context);
    return (async (offset, length) => {
      const exit = await run(read(offset, length));
      if (exit._tag === "Success") return exit.value;
      throw Option.getOrElse(Cause.findErrorOption(exit.cause), () => Cause.squash(exit.cause));
    }) satisfies ReadBlob;
  });

export interface Source {
  readonly base: string;
  readonly platform: string;
  readonly custom: boolean;
}

export const sourceOf = Effect.gen(function* () {
  const base = yield* Effect.orDie(
    Config.withDefault(Config.String(updateUrlVariable), defaultUpdateUrl),
  );
  return {
    base: base.replace(/\/+$/u, ""),
    platform: platformOf(process.platform, process.arch),
    custom: base !== defaultUpdateUrl,
  } satisfies Source;
});

const pointerUrl = (source: Source) => `${source.base}/update/version.json`;

export const assetUrl = (source: Source, version: string, kind: "index.json.gz" | "blob") =>
  `${source.base}/${version}/pico-${version}-${source.platform}.${kind}`;

const fetched = (
  url: string,
  what: string,
  missing: { readonly message: string; readonly todo: string },
) =>
  fetchBytes({ url }).pipe(
    Effect.catchTag("FetchFailed", (error) =>
      error.kind === "status" && error.status === 404
        ? failWith(ExitCode.failure, missing.message, missing.todo)
        : failWith(
            ExitCode.failure,
            `could not fetch ${what}: ${error.message}`,
            "check the network and run `usepico update` again",
          ),
    ),
  );

const Pointer = Schema.Struct({ version: Schema.String });

// The version the pointer names. It is asked for in every run. A 404 means "unknown for now".
export const readPointer = (source: Source) =>
  Effect.gen(function* () {
    const { bytes } = yield* fetched(pointerUrl(source), "the update pointer", {
      message: `the version to update to is not known right now${
        source.custom ? ` (${pointerUrl(source)} answered 404)` : ""
      }`,
      todo: source.custom
        ? `try again in a few minutes, or check ${updateUrlVariable}, which is set`
        : "try again in a few minutes",
    });
    const pointer = yield* Schema.decodeEffect(Schema.fromJsonString(Pointer))(
      new TextDecoder().decode(bytes),
    ).pipe(Effect.option);
    if (Option.isNone(pointer) || !versionPattern.test(pointer.value.version))
      return yield* failWith(
        ExitCode.failure,
        `${pointerUrl(source)} does not name a version like 2027.102.0`,
        "try again in a few minutes",
      );
    return pointer.value.version;
  });

export const readIndexBytes = (source: Source, version: string) =>
  Effect.map(
    fetched(assetUrl(source, version, "index.json.gz"), `the index of ${version}`, {
      message: `pico ${version} has no release for ${source.platform}`,
      todo: "try again in a few minutes, or update to a version that has one",
    }),
    ({ bytes }) => bytes,
  );
