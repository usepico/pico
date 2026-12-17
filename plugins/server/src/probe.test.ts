import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { unopened } from "@usepico/server/protocol";

const endpoint = { port: 41_234, token: "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w" };

// Node's fetch, which Electron's main process has, wraps the refused connection in a TypeError.
const nodeRefused: typeof globalThis.fetch = Object.assign(
  () =>
    Promise.reject(
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:41234"), {
          code: "ECONNREFUSED",
        }),
      }),
    ),
  { preconnect: () => undefined },
);

describe("unopened", () => {
  it.effect("tells nothing listens when the fetch of Node refuses the connection", () =>
    Effect.gen(function* () {
      const reason = yield* unopened(endpoint).pipe(
        Effect.provideService(FetchHttpClient.Fetch, nodeRefused),
      );
      expect(reason).toStrictEqual({ _tag: "NothingListens", port: endpoint.port });
    }),
  );
});
