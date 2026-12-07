import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import { authFile, contextOf, startModels, tempDir, userText } from "../test/plugin-host.ts";

const opusRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };
const main = "github-copilot/claude-opus-5.5#high";

describe("pico/models credentials", () => {
  it.effect(
    "fail a call naming the file and the provider when the file is missing, and create no file",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const file = `${yield* tempDir}/omp/agent.db`;
        const models = yield* startModels(
          { authFile: file, roles: { main } },
          { fakeUrl: fake.url },
        );
        expect(yield* models.call(contextOf(opusRef, [userText(1, "Hi.")]))).toEqual({
          _tag: "Error",
          error: {
            _tag: "Rejected",
            message: `cannot read the credentials for github-copilot from ${file}: the file does not exist; log in to github-copilot with omp, or set authFile in [plugins."pico/models"]`,
          },
        });
        expect(fake.seen).toEqual([]);
        expect(yield* Effect.promise(() => Bun.file(file).exists())).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fail a call naming the file and the provider when the file holds no credentials for it",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const file = yield* authFile(yield* tempDir, { "other-provider": "key-1" });
        const models = yield* startModels(
          { authFile: file, roles: { main } },
          { fakeUrl: fake.url },
        );
        expect(yield* models.call(contextOf(opusRef, [userText(1, "Hi.")]))).toEqual({
          _tag: "Error",
          error: {
            _tag: "Rejected",
            message: `found no credentials for github-copilot in ${file}; log in to github-copilot with omp, or set authFile in [plugins."pico/models"]`,
          },
        });
        expect(fake.seen).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

const usageLimit = JSON.stringify({
  error: { type: "usage_limit_reached", message: "usage limit reached" },
});
const badCredentials = JSON.stringify({ error: { message: "bad credentials" } });

const files = (file: string) =>
  Effect.promise(() =>
    Promise.all(
      [file, `${file}-wal`, `${file}-shm`].map(async (path) =>
        (await Bun.file(path).exists()) ? Bun.file(path).bytes() : undefined,
      ),
    ),
  );

describe("omp's agent.db", () => {
  it.effect(
    "stays byte for byte as it was through a reply, a usage limit, a refused key and a 503",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const file = yield* authFile(yield* tempDir, {
          "github-copilot": "tid=fake;exp=9999999999",
        });
        const before = yield* files(file);
        expect(before.map((bytes) => bytes !== undefined)).toEqual([true, true, true]);
        const models = yield* startModels(
          { authFile: file, roles: { main } },
          { fakeUrl: fake.url },
        );
        const call = () => models.call(contextOf(opusRef, [userText(1, "Hi.")]));
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(yield* call()).toMatchObject({ _tag: "Reply" });
        fake.answer([status(429, {}, usageLimit)]);
        yield* call();
        fake.answer([status(401, {}, badCredentials)]);
        yield* call();
        fake.answer([status(503, {}, badCredentials)]);
        expect(yield* call()).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
        expect(yield* files(file)).toEqual(before);
      }).pipe(Effect.scoped),
  );

  it.effect("reaches the next call when omp logs in after pico started", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const dir = yield* tempDir;
      const file = yield* authFile(dir, { "other-provider": "key-1" });
      const models = yield* startModels({ authFile: file, roles: { main } }, { fakeUrl: fake.url });
      const call = () => models.call(contextOf(opusRef, [userText(1, "Hi.")]));
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      expect(yield* call()).toMatchObject({ _tag: "Error" });
      yield* authFile(dir, { "github-copilot": "tid=fake;exp=9999999999" });
      expect(yield* call()).toMatchObject({ _tag: "Reply" });
      expect(fake.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("fails a call on an expired login before any request, and renews nothing", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const file = yield* authFile(yield* tempDir, {
        "github-copilot": {
          type: "oauth",
          access: "gho-expired",
          refresh: "gho-expired",
          expires: 1,
        },
      });
      const before = yield* files(file);
      const models = yield* startModels({ authFile: file, roles: { main } }, { fakeUrl: fake.url });
      expect(yield* models.call(contextOf(opusRef, [userText(1, "Hi.")]))).toEqual({
        _tag: "Error",
        error: {
          _tag: "Rejected",
          message: `the github-copilot login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to github-copilot again with omp`,
        },
      });
      expect(fake.seen).toEqual([]);
      expect(yield* files(file)).toEqual(before);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a call whose login the provider refuses, and leaves the next call's failure its own",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const file = yield* authFile(yield* tempDir, {
          "github-copilot": {
            type: "oauth",
            access: "gho-1",
            refresh: "gho-1",
            expires: 4_102_444_800_000,
          },
        });
        const models = yield* startModels(
          { authFile: file, roles: { main } },
          { fakeUrl: fake.url },
        );
        const call = () => models.call(contextOf(opusRef, [userText(1, "Hi.")]));
        fake.answer([status(401, {}, badCredentials)]);
        expect(yield* call()).toEqual({
          _tag: "Error",
          error: {
            _tag: "Rejected",
            message: `the github-copilot login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to github-copilot again with omp`,
          },
        });
        fake.answer([status(503, {}, badCredentials)]);
        expect(yield* call()).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
      }).pipe(Effect.scoped),
  );
});
