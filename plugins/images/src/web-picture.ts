import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@usepico/kernel-api";
import { sourceLimit } from "./api.ts";
import { imageFormat, signatureLength } from "./format.ts";

const redirectLimit = 5;

const headers = {
  accept: "image/png, image/jpeg, image/gif, image/webp, */*;q=0.1",
  "user-agent": "pico",
};

const joined = (chunks: ReadonlyArray<Uint8Array>) =>
  new Uint8Array(Bun.concatArrayBuffers([...chunks]));

const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

const permitted = ({ protocol, username, password }: URL) =>
  (protocol === "https:" || protocol === "http:") && username === "" && password === "";

const firstSentence = (message: string) => message.split(/\.\s/u)[0] ?? message;

// Bytes of a picture served at an http or https address, or undefined when the first bytes are none. At most
// sourceLimit + 1 bytes are read, which is enough for add to refuse a picture that is too large.
export const downloadPicture = (start: URL) =>
  Effect.suspend(() => {
    let url = start;
    const answer = Effect.gen(function* () {
      const client = HttpClient.withScope(yield* HttpClient.HttpClient);
      const response = yield* client.execute(HttpClientRequest.get(url.href, { headers }));
      const { location } = response.headers;
      if (isRedirect(response.status) && location !== undefined) return { location };
      if (response.status < 200 || response.status >= 300)
        return yield* ActionFailed.failed(`it answered HTTP ${response.status}`);
      const chunks: Array<Uint8Array> = [];
      let size = 0;
      let isPicture = true;
      // Ending the read here closes the connection, so the rest of a large body is never fetched.
      yield* Stream.runForEachWhile(response.stream, (chunk) =>
        Effect.sync(() => {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= signatureLength && imageFormat(joined(chunks)) === undefined)
            isPicture = false;
          return isPicture && size <= sourceLimit;
        }),
      );
      const data = joined(chunks).subarray(0, sourceLimit + 1);
      return { data: isPicture && imageFormat(data) !== undefined ? data : undefined };
    }).pipe(
      Effect.scoped,
      Effect.catchTag("HttpClientError", ({ cause, message }) =>
        ActionFailed.failed(firstSentence(cause instanceof Error ? cause.message : message)),
      ),
    );
    return Effect.gen(function* () {
      for (let redirects = 0; ; redirects++) {
        if (!permitted(url))
          return yield* ActionFailed.failed(
            "it is not an http or https address without a user name or password",
          );
        const answered = yield* answer;
        if ("data" in answered) return answered.data;
        if (redirects === redirectLimit)
          return yield* ActionFailed.failed(`it redirected ${redirectLimit} times`);
        const next = URL.parse(answered.location, url.href);
        if (next === null)
          return yield* ActionFailed.failed("it redirected to an address that is no URL");
        url = next;
      }
    });
  }).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provide(FetchHttpClient.layer),
  );
