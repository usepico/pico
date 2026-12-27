import { expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { fakeModel, reply } from "../test/fake-model.ts";
import { authFile, request, startModels, tempDir, user } from "../test/models.ts";

const model = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };

const keyOf = (seen: { readonly headers: Headers }) =>
  JSON.stringify([...seen.headers.values()]).match(/tid=\w+/u)?.[0];

it.effect(
  "reads the login file again for each reply, so a saved file is used by the next one, and null goes back to the default place",
  () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer(["1", "2", "3"].map((text) => reply([{ type: "text", text }])));
      const first = yield* authFile(yield* tempDir, {
        "github-copilot": "tid=first;exp=9999999999",
      });
      const second = yield* authFile(yield* tempDir, {
        "github-copilot": "tid=second;exp=9999999999",
      });
      const home = yield* tempDir;
      yield* FileSystem.FileSystem.use((fs) =>
        fs.makeDirectory(`${home}/.omp/agent`, { recursive: true }),
      ).pipe(Effect.provide(BunFileSystem.layer));
      yield* authFile(`${home}/.omp/agent`, { "github-copilot": "tid=default;exp=9999999999" });
      const models = yield* startModels({ authFile: first }, { fakeUrl: fake.url, homedir: home });
      const ask = models.reply(request(model, [user("Hi.")]));
      yield* ask;
      expect(yield* models.saveAuthFile(second)).toStrictEqual({ _tag: "Saved" });
      yield* ask;
      expect(yield* models.saveAuthFile(null)).toStrictEqual({ _tag: "Saved" });
      yield* ask;
      expect(fake.seen.map(keyOf)).toStrictEqual(["tid=first", "tid=second", "tid=default"]);
    }),
);

it.effect("names the file a reply uses when it cannot read it", () =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const first = yield* authFile(yield* tempDir, { "github-copilot": "tid=first;exp=9999999999" });
    const models = yield* startModels({ authFile: first }, { fakeUrl: fake.url });
    yield* models.saveAuthFile("/nowhere/agent.db");
    const answer = yield* models.reply(request(model, [user("Hi.")]));
    expect(answer).toMatchObject({
      _tag: "Error",
      error: { message: expect.stringContaining("/nowhere/agent.db") },
    });
  }),
);
