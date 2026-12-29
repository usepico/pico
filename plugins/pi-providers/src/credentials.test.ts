import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import {
  authFile,
  heldOpen,
  request,
  copilotKey,
  startModels,
  tempDir,
  user,
} from "../test/models.ts";

const opusRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };

describe("pico/pi-providers credentials", () => {
  it.effect(
    "fail a call naming the file and the provider when the file is missing, and create no file",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const file = `${yield* tempDir}/omp/agent.db`;
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
          _tag: "Error",
          model: opusRef,
          error: {
            _tag: "Rejected",
            message: `cannot read the credentials for github-copilot from ${file}: the file does not exist; log in to github-copilot with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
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
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
          _tag: "Error",
          model: opusRef,
          error: {
            _tag: "Rejected",
            message: `found no credentials for github-copilot in ${file}; log in to github-copilot with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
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
        yield* heldOpen(file);
        const before = yield* files(file);
        expect(before.map((bytes) => bytes !== undefined)).toEqual([true, true, true]);
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        const call = () => models.reply(request(opusRef, [user("Hi.")]));
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        expect(yield* call()).toMatchObject({ _tag: "Reply" });
        fake.answer([status(429, {}, usageLimit)]);
        expect(yield* call()).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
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
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      const call = () => models.reply(request(opusRef, [user("Hi.")]));
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      expect(yield* call()).toMatchObject({ _tag: "Error" });
      yield* authFile(dir, { "github-copilot": "tid=fake;exp=9999999999" });
      expect(yield* call()).toMatchObject({ _tag: "Reply" });
      expect(fake.seen).toHaveLength(1);
      // omp stays open, so its new login stays in the WAL.
      const omp = yield* Effect.acquireRelease(
        Effect.promise(() => AuthStorage.create(file, { copilotBillingProbe: false })),
        (omp) => Effect.sync(() => omp.close()),
      );
      yield* Effect.promise(() =>
        omp.credentials.set("anthropic", { type: "api_key", key: "k-1" }),
      );
      expect(yield* models.reply(request(fable, [user("Hi.")]))).toMatchObject({ _tag: "Reply" });
    }).pipe(Effect.scoped),
  );

  it.effect("serves a reply when omp closed it and left no WAL beside it", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const file = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
      yield* Effect.sync(() => {
        const omp = new Database(file);
        omp.run("PRAGMA wal_checkpoint(TRUNCATE)");
        omp.close();
      });
      const fs = yield* FileSystem.FileSystem;
      for (const suffix of ["-wal", "-shm"]) yield* fs.remove(`${file}${suffix}`, { force: true });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toMatchObject({ _tag: "Reply" });
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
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
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
        _tag: "Error",
        model: opusRef,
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
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        const call = () => models.reply(request(opusRef, [user("Hi.")]));
        fake.answer([status(401, {}, badCredentials)]);
        expect(yield* call()).toEqual({
          _tag: "Error",
          model: opusRef,
          error: {
            _tag: "Rejected",
            message: `the github-copilot login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to github-copilot again with omp`,
            status: 401,
          },
        });
        fake.answer([status(503, {}, badCredentials)]);
        expect(yield* call()).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
      }).pipe(Effect.scoped),
  );
});

const withEnv = (name: string, value: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env[name];
      Bun.env[name] = value;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env[name];
        else Bun.env[name] = before;
      }),
  );

const fable = { provider: "anthropic", model: "claude-fable-5" };

// An answer the test releases, so a second call can run while the first one waits.
const held = (answer: (request: Request) => Response) => {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release: () => release(),
    answer: async (request: Request) => {
      await released;
      return answer(request);
    },
  };
};

describe("pico/pi-providers's keys", () => {
  it.effect(
    "come from omp's agent.db alone, never from the environment, even when omp holds none",
    () =>
      Effect.gen(function* () {
        yield* withEnv("ANTHROPIC_API_KEY", "env-key-0000");
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const dir = yield* tempDir;
        const none = yield* authFile(dir, { "other-provider": "key-1" });
        const models = yield* startModels({ authFile: none }, { fakeUrl: fake.url });
        expect(yield* models.reply(request(fable, [user("Hi.")]))).toMatchObject({
          error: {
            message: `found no credentials for anthropic in ${none}; log in to anthropic with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
          },
        });
        const expiredDir = yield* tempDir;
        const expired = yield* authFile(expiredDir, {
          anthropic: { type: "oauth", access: "sk-ant-oat-expired", refresh: "r", expires: 1 },
        });
        const withExpired = yield* startModels({ authFile: expired }, { fakeUrl: fake.url });
        expect(yield* withExpired.reply(request(fable, [user("Hi.")]))).toMatchObject({
          error: { message: expect.stringContaining("has expired or was refused") },
        });
        expect(fake.seen).toEqual([]);
        const storedDir = yield* tempDir;
        const stored = yield* authFile(storedDir, { anthropic: "stored-key-1" });
        const withStored = yield* startModels({ authFile: stored }, { fakeUrl: fake.url });
        expect(yield* withStored.reply(request(fable, [user("Hi.")]))).toMatchObject({
          _tag: "Reply",
        });
        expect(fake.seen.map(({ headers }) => headers.get("x-api-key"))).toEqual(["stored-key-1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "rotate among omp's keys after a 401 while the environment holds a key for the provider",
    () =>
      Effect.gen(function* () {
        yield* withEnv("ANTHROPIC_API_KEY", "env-key-0000");
        const fake = yield* fakeModel;
        fake.answer([status(401, {}, badCredentials), reply([{ type: "text", text: "Hello." }])]);
        const file = yield* authFile(yield* tempDir, {
          anthropic: ["stored-key-1", "stored-key-2"],
        });
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        expect(yield* models.reply(request(fable, [user("Hi.")]))).toMatchObject({
          _tag: "Reply",
        });
        expect(new Set(fake.seen.map(({ headers }) => headers.get("x-api-key")))).toEqual(
          new Set(["stored-key-1", "stored-key-2"]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("fail a call whose login omp sealed before any request, naming why", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const file = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
      yield* Effect.sync(() => {
        const db = new Database(file);
        db.run(
          "UPDATE auth_credentials SET data = 'c2VhbGVkLWJ5LW9tcA==', salt = 'c2FsdC0wMTIz' WHERE provider = 'github-copilot'",
        );
        db.close();
      });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
        _tag: "Error",
        model: opusRef,
        error: {
          _tag: "Rejected",
          message: `the github-copilot login in ${file} is sealed with omp's key in the system keychain, which pico does not read; pico cannot use a sealed omp login until it has a login of its own`,
        },
      });
      expect(fake.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fail a call naming the file when it holds credentials in a shape pi-ai cannot read, and read it once omp rewrites it",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const dir = yield* tempDir;
        const file = `${dir}/agent.db`;
        yield* Effect.sync(() => {
          const db = new Database(file);
          db.run("CREATE TABLE auth_credentials (id INTEGER PRIMARY KEY, nonsense TEXT)");
          db.close();
        });
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        const call = () => models.reply(request(opusRef, [user("Hi.")]));
        expect(yield* call()).toEqual({
          _tag: "Error",
          model: opusRef,
          error: {
            _tag: "Rejected",
            message: `cannot read the credentials for github-copilot from ${file}: no such column: provider`,
          },
        });
        yield* Effect.promise(() => Bun.file(file).delete());
        yield* authFile(dir, { "github-copilot": copilotKey });
        expect(yield* call()).toMatchObject({ _tag: "Reply" });
      }).pipe(Effect.scoped),
  );

  it.effect("fail a call naming the file when it is not an SQLite database", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const file = `${yield* tempDir}/agent.db`;
      yield* Effect.promise(() => Bun.write(file, "not a database\n".repeat(300)));
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
        _tag: "Error",
        model: opusRef,
        error: {
          _tag: "Rejected",
          message: `cannot read the credentials for github-copilot from ${file}: file is not a database`,
        },
      });
      expect(fake.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("fail a call whose key the provider refuses in pico's words, keeping the status", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([status(401, {}, badCredentials)]);
      const file = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toEqual({
        _tag: "Error",
        model: opusRef,
        error: {
          _tag: "Rejected",
          status: 401,
          message: `the github-copilot login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to github-copilot again with omp`,
        },
      });
    }).pipe(Effect.scoped),
  );

  it.effect("leave no copy of omp's logins in pico's data dir, also one a crash left there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const file = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
      const dir = `${yield* tempDir}/models`;
      const copies = `${dir}/credentials`;
      yield* fs.makeDirectory(copies, { recursive: true });
      for (const name of ["agent.db", "agent.db-wal", "agent.db-shm"])
        yield* fs.writeFileString(`${copies}/${name}`, "a copy a crash left");
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url, dir });
      expect(yield* fs.readDirectory(copies)).toEqual([]);
      expect(((yield* fs.stat(copies)).mode & 0o777).toString(8)).toBe("700");
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toMatchObject({
        _tag: "Reply",
      });
      expect(yield* fs.readDirectory(copies)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "change nothing through a link put where pico keeps the copy, at setup or before a copy",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const logins = yield* tempDir;
        const file = yield* authFile(logins, { "github-copilot": copilotKey });
        const elsewhere = yield* tempDir;
        yield* fs.chmod(elsewhere, 0o755);
        yield* fs.writeFileString(`${elsewhere}/notes.txt`, "not pico's");
        const dir = `${yield* tempDir}/models`;
        const copies = `${dir}/credentials`;
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.symlink(elsewhere, copies);
        const untouched = Effect.gen(function* () {
          expect(yield* fs.readDirectory(elsewhere)).toEqual(["notes.txt"]);
          expect(((yield* fs.stat(elsewhere)).mode & 0o777).toString(8)).toBe("755");
          expect((yield* fs.lstat(copies)).type).toBe("Directory");
        });
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url, dir });
        yield* untouched;
        // A first call waits until pico/pi-providers has loaded, and a new login makes the next call
        // copy omp's file again, so the link below meets that copy alone.
        const call = () => models.reply(request(opusRef, [user("Hi.")]));
        expect(yield* call()).toMatchObject({ _tag: "Reply" });
        yield* fs.remove(copies);
        yield* fs.symlink(elsewhere, copies);
        yield* authFile(logins, { "github-copilot": copilotKey, anthropic: "sk-ant-later-0123" });
        expect(yield* call()).toMatchObject({ _tag: "Reply" });
        yield* untouched;
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "take a stored key as the key itself, though an environment variable has its name",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        yield* withEnv("PICO_STORED_NAME", "env-key-1111");
        const storedDir = yield* tempDir;
        const stored = yield* authFile(storedDir, { anthropic: "PICO_STORED_NAME" });
        const withStored = yield* startModels({ authFile: stored }, { fakeUrl: fake.url });
        expect(yield* withStored.reply(request(fable, [user("Hi.")]))).toMatchObject({
          _tag: "Reply",
        });
        expect(fake.seen.map(({ headers }) => headers.get("x-api-key"))).toEqual([
          "PICO_STORED_NAME",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("follow omp's file when it changes in place and keeps its size and times", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const first = yield* authFile(yield* tempDir, { anthropic: "key-AAAA" });
      const second = yield* authFile(yield* tempDir, { anthropic: "key-BBBB" });
      for (const file of [first, second]) yield* heldOpen(file);
      const models = yield* startModels({ authFile: first }, { fakeUrl: fake.url });
      yield* models.reply(request(fable, [user("Hi.")]));
      const fs = yield* FileSystem.FileSystem;
      const before = yield* Effect.forEach(["", "-wal"], (suffix) => fs.stat(`${first}${suffix}`));
      for (const suffix of ["", "-wal"])
        yield* fs.writeFile(`${first}${suffix}`, yield* fs.readFile(`${second}${suffix}`));
      yield* Effect.forEach(["", "-wal"], (suffix, index) =>
        Effect.gen(function* () {
          const stat = before[index];
          if (stat === undefined) return;
          yield* fs.utimes(
            `${first}${suffix}`,
            Option.getOrThrow(stat.atime),
            Option.getOrThrow(stat.mtime),
          );
        }),
      );
      const after = yield* Effect.forEach(["", "-wal"], (suffix) => fs.stat(`${first}${suffix}`));
      expect(after.map(({ size, mtime, ino }) => [size, mtime, ino])).toEqual(
        before.map(({ size, mtime, ino }) => [size, mtime, ino]),
      );
      yield* models.reply(request(fable, [user("Hi.")]));
      expect(fake.seen.map(({ headers }) => headers.get("x-api-key"))).toEqual([
        "key-AAAA",
        "key-BBBB",
      ]);
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "let a call that waits on a 503 keep its failure while another call's login is refused",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const slow = held(
          () => status(503, {}, badCredentials)(new Request("http://x")) as Response,
        );
        fake.answer([slow.answer, status(401, {}, badCredentials)]);
        const file = yield* authFile(yield* tempDir, {
          "github-copilot": {
            type: "oauth",
            access: "gho-1",
            refresh: "gho-1",
            expires: 4_102_444_800_000,
          },
        });
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        const call = () => models.reply(request(opusRef, [user("Hi.")]));
        const waiting = yield* Effect.forkChild(call());
        yield* Effect.promise(() => fake.received);
        expect(yield* call()).toMatchObject({
          error: {
            _tag: "Rejected",
            message: expect.stringContaining("has expired or was refused"),
          },
        });
        slow.release();
        expect(yield* Fiber.join(waiting)).toMatchObject({ error: { _tag: "Transient" } });
      }).pipe(Effect.scoped),
  );

  it.effect("stay open for a call that started before omp's file changed", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const first = held(
        () => status(401, {}, badCredentials)(new Request("http://x")) as Response,
      );
      const hello = reply([{ type: "text", text: "Hello." }]);
      fake.answer([first.answer, hello, hello]);
      const dir = yield* tempDir;
      const file = yield* authFile(dir, {
        "github-copilot": [`${copilotKey};first`, `${copilotKey};second`],
      });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      const call = () => models.reply(request(opusRef, [user("Hi.")]));
      const waiting = yield* Effect.forkChild(call());
      yield* Effect.promise(() => fake.received);
      yield* authFile(dir, { "other-provider": "key-1" });
      expect(yield* call()).toMatchObject({ _tag: "Reply" });
      first.release();
      expect(yield* Fiber.join(waiting)).toMatchObject({ _tag: "Reply" });
      expect(fake.seen).toHaveLength(3);
    }).pipe(Effect.scoped),
  );
});
