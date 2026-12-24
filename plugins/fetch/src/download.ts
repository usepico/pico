import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Url from "effect/http/Url";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { bytesWithin } from "./bytes.ts";
import { downloadLimits as limits } from "./limits.ts";
import { firstSentence, Refused } from "./refused.ts";

export interface Downloaded {
  readonly url: URL;
  readonly contentType: string;
  readonly body: Uint8Array;
}

const headers = {
  accept: "text/markdown, text/html;q=0.9, */*;q=0.8",
  "user-agent": "Mozilla/5.0 (compatible; pico-fetch)",
};

// After the first sentence of a message Bun advises the caller of fetch.
const unanswered = ({ cause, message }: HttpClientError.HttpClientError) =>
  `did not answer in full: ${firstSentence(cause instanceof Error ? cause.message : message)}`;

const isEmpty = ({ reason }: HttpClientError.HttpClientError) => reason._tag === "EmptyBodyError";

const isRedirect = (status: number) => status >= 300 && status < 400;

export const download = (start: URL) =>
  Effect.suspend(() => {
    let url = start;
    const refused = (what: string) =>
      new Refused({
        why: `${url === start ? "it" : `it redirected to ${url.href}, which`} ${what}`,
      });
    const answer = Effect.gen(function* () {
      const client = HttpClient.withScope(yield* HttpClient.HttpClient);
      // As a string: the client parses the query of a URL object and writes it anew.
      const response = yield* client.execute(HttpClientRequest.get(url.href, { headers }));
      const { location } = response.headers;
      if (isRedirect(response.status) && location !== undefined) return { location };
      if (response.status < 200 || response.status >= 300)
        return yield* refused(`answered HTTP ${response.status}`);
      const content = Stream.catchIf(response.stream, isEmpty, () => Stream.empty);
      const body = yield* bytesWithin(content, limits.megabytes, () =>
        refused(`sent more than ${limits.megabytes} MB, the most one read downloads`),
      );
      return { url, contentType: response.headers["content-type"] ?? "", body };
    }).pipe(
      Effect.scoped,
      Effect.catchTag("HttpClientError", (error) => refused(unanswered(error))),
    );
    return Effect.gen(function* () {
      for (let redirects = 0; ; redirects++) {
        const answered = yield* answer;
        if (!("location" in answered)) return answered;
        if (redirects === limits.redirects)
          return yield* refused(`redirected again, after ${limits.redirects} redirects`);
        const next = Url.fromString(answered.location, url);
        if (Result.isFailure(next) || !/^https?:$/u.test(next.success.protocol))
          return yield* refused(
            `redirected to ${answered.location}, which is not an http or https URL`,
          );
        url = next.success;
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: `${limits.seconds} seconds`,
        orElse: () => refused(`did not finish answering within ${limits.seconds} seconds`),
      }),
    );
  }).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provide(FetchHttpClient.layer),
  );
