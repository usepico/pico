import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fakeModel } from "./fake-model.ts";

// Another process on the machine, such as a test daemon, asks for the fake's port on 127.0.0.1.
const intruder = (port: number) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      try {
        return Bun.serve({
          hostname: "127.0.0.1",
          port,
          fetch: () => new Response(null, { status: 404 }),
        });
      } catch {
        return undefined;
      }
    }),
    (server) => Effect.promise(async () => server?.stop(true)),
  );

describe("the daemon tests' fake model server", () => {
  it.effect("answers its own URL while another listener asks for its port on 127.0.0.1", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([[{ type: "text", text: "Hello." }]]);
      yield* intruder(Number(new URL(fake.url).port));
      const answer = yield* Effect.promise(() =>
        Bun.fetch(`${fake.url}/v1/messages`, { method: "POST", body: "{}" }),
      );
      expect(answer.status).toBe(200);
      expect(fake.seen.map(({ path }) => path)).toEqual(["/v1/messages"]);
    }).pipe(Effect.scoped),
  );
});
