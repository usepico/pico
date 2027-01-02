// Opens a login file holding a sealed login through credentials.ts in a process of its own and prints
// what happened to the system keychain. Bun.secrets is a stub before pi-ai loads, so the real keychain
// is never reached. The caller must leave NODE_ENV and BUN_ENV unset: pi-ai's vault is off under them.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const calls: Array<string> = [];
const stub = (method: string) => async () => {
  calls.push(method);
  return null;
};
Object.defineProperty(Bun, "secrets", {
  value: { get: stub("get"), set: stub("set"), delete: stub("delete") },
});

const { credentials } = await import("../src/credentials.ts");
const file = Bun.env.PICO_TEST_AUTH_FILE ?? "";
const dir = Bun.env.PICO_TEST_DATA_DIR ?? "";

const main = Effect.gen(function* () {
  const store = yield* credentials(Effect.succeed(file), dir);
  const ready = yield* store.ready;
  const key = yield* store.key("github-copilot", { modelId: "claude-opus-5.5" });
  const outcome = yield* Effect.promise(() => key.apiKey({}).then(() => "key", () => "none"));
  yield* Console.log(
    yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
      ready: [...ready],
      outcome,
      refusal: key.refusal(),
      calls,
    }),
  );
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
