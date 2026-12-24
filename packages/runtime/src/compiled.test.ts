import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { everyCase, everyCaseReport, servesEveryCase } from "../test/disk-plugins.ts";
import { authFile, fakeAnthropic, recordingProxy, said, serve } from "@usepico/pi/testing";
import {
  clientOf,
  created,
  createdOutcome,
  entries,
  exists,
  fileText,
  finished,
  shown,
  spawned,
  tempDir,
  usageErrors,
  writeFile,
} from "../test/runtime-process.ts";
import { report, withFirstParty } from "../test/first-party.ts";

const repo = `${import.meta.dirname}/../../..`;

const git = (root: string, ...args: ReadonlyArray<string>) =>
  Bun.spawnSync(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
    cwd: root,
  })
    .stdout.toString()
    .trim();

// GIT_DIR and GIT_WORK_TREE point the build's git at another checkout, so a test picks the commit and
// the changes the build sees while it compiles this repo's code. Bun caches a transpiled script larger
// than about 4 KB under HOME, which the build script is; the cache is off, so HOME shows only what
// the runtime writes.
const built = (root: string, outfile: string, checkout?: string) =>
  Effect.map(
    finished({
      runtime: [process.execPath, `${repo}/scripts/build-runtime.ts`],
      args: ["--outfile", outfile],
      root,
      env: {
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        ...(checkout === undefined ? {} : { GIT_DIR: `${checkout}/.git`, GIT_WORK_TREE: checkout }),
      },
    }),
    (build) => {
      expect(build.code).toBe(0);
      return [outfile];
    },
  );

const called = (home: string, action: string, input: Schema.Json) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, input)).pipe(Effect.scoped);

const tagOf = (outcome: { readonly _tag: string }) =>
  "output" in outcome ? String(Object(outcome.output).tag) : "";

// Reads a file through pico/files with no session, edits its second line with the tag that read
// showed, and sends the same edit again with the tag the file no longer has.
const readsAndEdits = (home: string, path: string) =>
  Effect.gen(function* () {
    yield* writeFile(path, "first line\nsecond line\nthird line\n");
    const read = yield* called(home, "pico/files/read", { path });
    const tag = tagOf(read);
    expect(read).toStrictEqual({
      _tag: "Success",
      output: { path, tag, text: `[${path}#${tag}]\n1:first line\n2:second line\n3:third line` },
    });
    expect(tag).toMatch(/^[0-9A-F]{4}$/u);
    const patch = { input: `[${path}#${tag}]\nPUT 2.=2:\n+second line, edited\n` };
    const edited = yield* called(home, "pico/files/edit", patch);
    const next = tagOf(edited);
    expect(next).toMatch(/^[0-9A-F]{4}$/u);
    expect(next).not.toBe(tag);
    expect(edited).toStrictEqual({
      _tag: "Success",
      output: {
        path,
        tag: next,
        diff: " 1|first line\n-2|second line\n+2|second line, edited\n 3|third line",
        text: `[${path}#${next}]\n1:first line\n2:second line, edited\n3:third line`,
      },
    });
    expect(yield* called(home, "pico/files/edit", patch)).toStrictEqual({
      _tag: "Failure",
      code: "failed",
      message: `${path} has changed on disk since the read that showed #${tag}. Show it again with \`read\`, then edit with the tag that read shows.`,
    });
    expect(yield* fileText(path)).toBe("first line\nsecond line, edited\nthird line\n");
  });

// The paths created under dir from now until the scope closes.
const createdIn = (dir: string) =>
  Effect.gen(function* () {
    const created: Array<string> = [];
    const fs = yield* FileSystem.FileSystem;
    yield* fs.watch(dir).pipe(
      Stream.runForEach((event) => Effect.sync(() => created.push(event.path))),
      Effect.forkScoped,
    );
    yield* Effect.sleep("100 millis");
    return created;
  }).pipe(Effect.provide(BunFileSystem.layer));

// The binary moved into an empty directory, so a run finds nothing the build left beside it.
const movedAlone = (binary: string, dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir);
    yield* fs.rename(binary, `${dir}/pico-runtime`);
    return [`${dir}/pico-runtime`];
  }).pipe(Effect.provide(BunFileSystem.layer));

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";
const S2 = "01KDVDNA006WS0A7AS7VS1T4TS";
const I1 = "01KDVDNAZ9GMVY4WD7SY5WWXHK";

const Transcript = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
type Transcript = typeof Transcript.Type;

describe("the compiled pico-runtime", () => {
  it.live(
    "prints the 12-character commit it was built from, with -dirty and a hash of the changes when the checkout has an untracked file that git status hides, makes no home, and writes nothing into the repo while it builds",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const inRepo = yield* createdIn(repo);
        const checkout = `${root}/checkout`;
        yield* writeFile(`${checkout}/a.txt`, "a\n");
        git(checkout, "init", "--quiet");
        git(checkout, "add", "a.txt");
        git(checkout, "commit", "--quiet", "-m", "a");
        const commit = git(checkout, "rev-parse", "HEAD").slice(0, 12);
        expect(commit).toMatch(/^[0-9a-f]{12}$/u);
        const version = ["--home", `${root}/home`, "version"];

        const clean = yield* built(root, `${root}/clean/pico-runtime`, checkout);
        expect(yield* finished({ runtime: clean, args: version, root })).toEqual({
          code: 0,
          stdout: `${commit}\n`,
          stderr: "",
        });

        git(checkout, "config", "status.showUntrackedFiles", "no");
        yield* writeFile(`${checkout}/b.txt`, "b\n");
        const dirty = yield* built(root, `${root}/dirty/pico-runtime`, checkout);
        expect(yield* finished({ runtime: dirty, args: version, root })).toEqual({
          code: 0,
          stdout: expect.stringMatching(new RegExp(`^${commit}-dirty-[0-9a-f]{12}\\n$`, "u")),
          stderr: "",
        });
        expect(yield* exists(`${root}/home`)).toBe(false);
        yield* Effect.sleep("100 millis");
        expect(inRepo.filter((path) => path.endsWith(".bun-build"))).toEqual([]);
      }),
    120_000,
  );

  it.live(
    "built from this checkout and moved alone to another directory, prints its commit, and runs like the source entry: help ignores a .env and a bunfig.toml in its working directory, usage errors exit 64 and, like help, write nothing under HOME, the daemon boots on --home before or after the subcommand, on a home with this checkout's plugins creates a session whose pi-natives addon pico/models carries in its own version directory, extracting it nowhere whatever PI_NATIVES_DIR says, reads and edits a file through pico/files, a held home exits 75, a bad pico.toml exits 78, and SIGTERM or SIGINT exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* built(root, `${root}/build/pico-runtime`);
        expect(yield* entries(`${root}/build`)).toEqual(["pico-runtime"]);
        const runtime = yield* movedAlone(`${root}/build/pico-runtime`, `${root}/alone`);
        const head = git(repo, "rev-parse", "HEAD").slice(0, 12);
        expect(
          yield* finished({ runtime, args: ["--home", `${root}/version-home`, "version"], root }),
        ).toEqual({
          code: 0,
          stdout: expect.stringMatching(new RegExp(`^${head}(-dirty-[0-9a-f]{12})?\\n$`, "u")),
          stderr: "",
        });

        const cwd = `${root}/cwd`;
        yield* writeFile(`${cwd}/.env`, "FORCE_COLOR=1\n");
        yield* writeFile(`${cwd}/bunfig.toml`, 'preload = ["./preload.ts"]\n');
        yield* writeFile(`${cwd}/preload.ts`, 'console.log("preloaded");\n');
        const help = yield* finished({ runtime, args: ["--help"], root: cwd });
        expect(shown(help)).toEqual({ code: 0, helps: 1, stderr: "" });
        expect(help.stdout).not.toContain("preloaded");
        expect(help.stdout).not.toContain("\u001b[");
        expect(yield* entries(cwd)).toEqual([".env", "bunfig.toml", "preload.ts"]);

        const env = { PICO_HOME: `${root}/env-home` };
        for (const [args, error] of usageErrors(root))
          expect({ args, ...shown(yield* finished({ runtime, args, root, env })) }).toEqual({
            args,
            code: 64,
            helps: 1,
            stderr: expect.stringContaining(error),
          });
        expect(yield* entries(root)).toEqual(["alone", "build", "cwd"]);

        const home = `${root}/home`;
        const beside = yield* entries(root);
        yield* withFirstParty(home);
        const first = yield* spawned({ runtime, args: ["--home", home, "daemon"], root });
        yield* first.ready;
        expect(first.stdout().split("\n")).toEqual(report());
        expect(yield* created(home, S1, root)).toStrictEqual(createdOutcome);
        yield* readsAndEdits(home, `${cwd}/notes.txt`);
        expect(yield* exists(`${home}/cache`)).toBe(false);
        expect(yield* entries(root)).toEqual([...beside, "home"].toSorted());
        expect(yield* exists(`${home}/state/daemon.lock`)).toBe(true);
        expect(yield* finished({ runtime, args: ["daemon", "--home", home], root })).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}\n`,
        });
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);

        const second = yield* spawned({
          runtime,
          args: ["daemon", "--home", home],
          root,
          env: { PI_NATIVES_DIR: `${root}/elsewhere` },
        });
        yield* second.ready;
        expect(second.stdout().split("\n")).toEqual(report());
        expect(yield* created(home, S2, root)).toStrictEqual(createdOutcome);
        expect(yield* exists(`${home}/cache`)).toBe(false);
        expect(yield* exists(`${root}/elsewhere`)).toBe(false);
        expect(yield* entries(root)).toEqual([...beside, "home"].toSorted());
        yield* second.signal("SIGINT");
        expect(yield* second.exited).toBe(0);

        const broken = `${root}/broken`;
        yield* writeFile(`${broken}/user/pico.toml`, "[plugins\n");
        expect(yield* finished({ runtime, args: ["--home", broken, "daemon"], root })).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(
            new RegExp(
              `^pico-daemon: ${RegExp.escape(`${broken}/user/pico.toml`)}: [^\\n]+\\n$`,
              "u",
            ),
          ),
        });
      }),
    120_000,
  );

  it.live(
    "built from this checkout, on a home with this checkout's plugins, answers input sent through pico/server with a reply of the model pico/models calls, and the transcript holds the input, the model's result and the run's end",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = yield* built(root, `${root}/build/pico-runtime`);
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* writeFile(
          `${home}/user/pico.toml`,
          `[plugins."@usepico/pi"]\nauthFile = "${auth}"\n\n[plugins."@usepico/base"]\ncwd = false\n`,
        );
        const provider = fakeAnthropic(() => [said("Hello from the fake model.")]);
        const skill = `${root}/.agents/skills/greet/SKILL.md`;
        yield* writeFile(skill, "---\nname: greet\ndescription: Greets the user.\n---\n");
        const daemon = yield* spawned({
          runtime,
          args: ["--home", home, "daemon"],
          root,
          env: { ANTHROPIC_BASE_URL: yield* serve(provider) },
        });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual(report());
        const client = yield* clientOf(home);
        expect(yield* created(home, S1, root)).toStrictEqual(createdOutcome);
        expect(
          yield* client.call("pico/loop/send", { session: S1, id: I1, text: "Hi." }),
        ).toStrictEqual({ _tag: "Success", output: { _tag: "Sent", seq: 2 } });
        const read = client.call("pico/transcript/read", { session: S1, limit: 100 });
        let entries: Transcript["entries"] = [];
        while (!entries.some(({ kind }) => kind === "run-end")) {
          yield* Effect.sleep("50 millis");
          const answer = yield* read;
          if (answer._tag !== "Success") return yield* Effect.die(answer);
          entries = (yield* Schema.decodeUnknownEffect(Transcript)(answer.output)).entries;
        }
        expect(entries.map(({ kind, data }) => ({ kind, data }))).toEqual([
          { kind: "model", data: { model: { provider: "anthropic", model: "claude-fable-5" } } },
          { kind: "input", data: { from: "pico/server", text: "Hi." } },
          { kind: "run-start", data: {} },
          {
            kind: "model-result",
            data: expect.objectContaining({
              _tag: "Reply",
              content: [{ type: "text", text: "Hello from the fake model." }],
              stop: "end",
            }),
          },
          { kind: "run-end", data: { _tag: "Done" } },
        ]);
        expect(provider.bodies).toMatchObject([
          {
            system: [
              {
                text: expect.stringMatching(
                  new RegExp(
                    `^You are pico, an agent working on the user's machine\\. .+\\n\\n# Environment\\nPlatform: ${process.platform} ${process.arch}$`,
                    "su",
                  ),
                ),
              },
              {
                text: [
                  "Skills: when a task matches one below, read its SKILL.md first and follow it.",
                  `- greet: Greets the user. (${skill})`,
                ].join("\n"),
              },
              {
                text: [
                  "Deferred tools (tool_search finds, tool_run calls):",
                  "- history (history_read, history_search): Search and read what users and the assistant wrote in every session.",
                ].join("\n"),
              },
              { text: expect.stringMatching(/^# Ended runs\n/u) },
              { text: expect.stringMatching(/^# Ledger\n/u) },
              {
                text: expect.stringContaining(
                  `# Scratch directory\n${home}/data/@usepico/scratch/${S1}\n`,
                ),
              },
            ],
          },
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "built from this checkout, on a home with this checkout's plugins, contacts nothing but the model endpoint while it boots and sends a Codex request",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = yield* built(root, `${root}/build/pico-runtime`);
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const auth = yield* authFile(`${root}/auth/agent.db`, "key-1", "openai-codex");
        yield* writeFile(
          `${home}/user/pico.toml`,
          `[plugins."@usepico/pi"]\nauthFile = "${auth}"\n`,
        );
        const proxy = yield* recordingProxy;
        const proxied = `http://127.0.0.1:${proxy.port}`;
        const daemon = yield* spawned({
          runtime,
          args: ["--home", home, "daemon"],
          root,
          env: {
            NODE_ENV: "production",
            HTTP_PROXY: proxied,
            HTTPS_PROXY: proxied,
            ALL_PROXY: proxied,
            http_proxy: proxied,
            https_proxy: proxied,
            all_proxy: proxied,
            NO_PROXY: "",
            no_proxy: "",
          },
        });
        yield* daemon.ready;
        const client = yield* clientOf(home);
        const answer = yield* client.call(
          "pico/models/reply",
          {
            model: { provider: "openai-codex", model: "gpt-5.6-luna" },
            messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
          },
          { timeout: Duration.seconds(60) },
        );
        expect(answer).toMatchObject({ _tag: "Success", output: { _tag: "Error" } });
        expect(new Set(proxy.lines)).toEqual(new Set(["CONNECT chatgpt.com:443 HTTP/1.1"]));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "built from this checkout, loads plugins installed on disk beside pico/daemon, one bundled with an older effect and its pico.toml setting decoded, reports why each other one is off, serves their actions and streams to a client, and writes nothing outside the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = yield* built(root, `${root}/build/pico-runtime`);
        const home = `${root}/home`;
        yield* everyCase(root, home);
        const daemon = yield* spawned({ runtime, args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual(everyCaseReport(home));
        yield* servesEveryCase(home);
        expect(yield* entries(root)).toEqual(["build", "home"]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
