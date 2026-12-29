import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  authFile,
  called,
  fakeAnthropic,
  type Reply,
  said,
  serve,
  toolNamesIn,
} from "@usepico/pi-providers/testing";
import { seedSettings } from "@usepico/settings/testing";
import { homeWith, launchLog, built } from "../test/lifecycle-process.ts";
import { sharedRelease } from "../test/release.ts";
import { report } from "../test/first-party.ts";
import {
  clientOf,
  created,
  fileText,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { type Folder, manifest, written } from "../test/user-plugins.ts";

const checkout = `${import.meta.dirname}/../../..`;

describe("the tool names of pico's own plugins", () => {
  it.live(
    "are all different, with every setting that adds tools on, and every plugin but pico/relay, which is off by default and registers no tools, is on",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/workspaces/tools": true });
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual(report());
        expect(yield* fileText(`${checkout}/plugins/relay/package.json`)).not.toContain(
          "@usepico/tools",
        );
      }).pipe(Effect.scoped),
    300_000,
  );
});

const shared = sharedRelease();

const noting = (
  tools: ReadonlyArray<string>,
  name = "notes",
  handler: "succeeds" | "dies" | "hangs" = "succeeds",
): Folder => ({
  "package.json": manifest(`@me/${name}`),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { seedSettings } from "@usepico/settings/testing";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";

const NotesApi = Plugin.api("me/${name}", {
  actions: { note: Action.define({ description: "Answers a note.", output: Schema.String }) },
});
export default Plugin.define(NotesApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        ToolsApi.hooks.register,
        (groups) =>
          ${{ succeeds: "", dies: 'Effect.die("the notebook is locked") ||', hangs: "Effect.never ||" }[handler]}
          Effect.succeed([
            ...groups,
            {
              group: "notes",
              description: "Notes.",
              tools: ${JSON.stringify(tools)}.map((tool) => ({ tool, action: NotesApi.actions.note.name, mode: "eager" as const })),
            },
          ]),
        { stage: "extend" },
      ),
      { note: { run: () => Effect.succeed("a note from me/${name}") } },
    ),
});
`,
});

const profiling: Folder = {
  "package.json": manifest("@me/profiling"),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";

export default Plugin.define(Plugin.api("me/profiling", {}), {
  requires: [ProfilesApi],
  setup: () =>
    Hooks.on(
      ProfilesApi.hooks.define,
      (all) => Effect.succeed([...all, { name: "me/worker", off: ["me/notes"] }]),
      { stage: "extend" },
    ),
});
`,
};

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const events = (log: ReadonlyArray<string>) =>
  log.map((line) => line.replace(/^version=\S+ (?:pid=\d+ )?/u, ""));

const session = "01KDVDNA006WS0A7AS7VS1T4TR";

// Starts pico on a home whose model is a stand-in, then sends it one input and answers the stand-in's
// requests with the calls and the final reply.
const asking = (replies: Array<Reply>) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
    yield* writeFile(`${root}/fact.txt`, "the answer is 42\n");
    const provider = fakeAnthropic(replies);
    const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
    return { root, auth, provider, env };
  });

const sent = (home: string, root: string, text: string, id: string) =>
  Effect.gen(function* () {
    const outcome = yield* created(home, session, root);
    expect(outcome).toMatchObject({ _tag: "Success" });
    const client = yield* clientOf(home);
    yield* client.call("pico/loop/send", { session, id, text });
  }).pipe(Effect.scoped);

const waitFor = (what: string, read: () => boolean) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    while ((yield* Clock.currentTimeMillis) < end) {
      if (read()) return;
      yield* Effect.sleep("100 millis");
    }
    return yield* Effect.die(`timed out waiting for ${what}`);
  });

describe("a daemon whose plugins register tools", () => {
  it.live(
    "refuses a name two plugins register and starts again without user plugins, where read runs pico/files-tools; a restart with the user's tool renamed has both tools; with pico/files-tools off the user's read is the tool",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const { root, auth, provider, env } = yield* asking([
          [called("c1", "read", { path: "fact.txt" })],
          [said("It is 42.")],
          [said("ok")],
          [called("c3", "read", {})],
          [said("a note")],
        ]);
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* written(home, { notes: noting(["read"]) });
        const started = yield* run(["start"], env);
        expect(started.code).toBe(0);
        expect(started.stdout).toContain('tool "read" is in both pico/files-tools and me/notes');
        expect(events(yield* launchLog(home))).toEqual([
          "event=spawn",
          "event=exit code=79",
          "event=spawn restricted=true",
          "event=ready",
        ]);
        yield* sent(home, root, "What is in fact.txt?", "01KDVDNAZ9GMVY4WD7SY5WWXHK");
        yield* waitFor("the answer", () => provider.requests.length === 2);
        const names = toolNamesIn(provider.bodies[0]);
        expect(names).toContain("read");
        expect(names).not.toContain("pico_files_tools_read");
        expect(names).not.toContain("me_notes_note");
        expect(json(provider.bodies[1])).toContain("the answer is 42");

        yield* written(home, { notes: noting(["read_note"]) });
        expect((yield* run(["restart"], env)).code).toBe(0);
        expect(
          events(yield* launchLog(home)).filter((line) => line.includes("restricted")),
        ).toEqual(["event=spawn restricted=true"]);
        yield* sent(home, root, "hi", "01KDVDNAZ9GMVY4WD7SY5WWXHM");
        yield* waitFor("the second run", () => provider.requests.length === 3);
        expect(toolNamesIn(provider.bodies[2])).toEqual(
          expect.arrayContaining(["read", "read_note"]),
        );

        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/files-tools"]\nenabled = false\n',
        );
        yield* written(home, { notes: noting(["read"]) });
        expect((yield* run(["restart"], env)).stdout).not.toContain("is in both");
        expect(
          events(yield* launchLog(home)).filter((line) => line.includes("restricted")),
        ).toEqual(["event=spawn restricted=true"]);
        yield* sent(home, root, "note", "01KDVDNAZ9GMVY4WD7SY5WWXHN");
        yield* waitFor("the third run", () => provider.requests.length === 5);
        expect(json(provider.bodies[4])).toContain("a note from me/notes");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "refuses the start with one problem per name, also when a profile turns a plugin off, and names tool_search, a plugin that registers a name twice and three plugins",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        yield* written(home, {
          profiling,
          notes: noting(["read"]),
          search: noting(["tool_search"], "search"),
          dup: noting(["dup", "dup"], "dup"),
          a: noting(["shared"], "a"),
          b: noting(["shared"], "b"),
          c: noting(["shared"], "c"),
        });
        const started = yield* run(["start"]);
        expect(started.code).toBe(0);
        const problems = started.stdout.split("\n").filter((line) => line.includes('tool "'));
        expect(problems.map((line) => line.trim())).toEqual([
          '- tool "dup" is in me/dup more than once',
          '- tool "read" is in both pico/files-tools and me/notes',
          '- tool "shared" is in me/a, me/b and me/c',
          '- tool "tool_search" is in both pico/tools and me/search',
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "starts normally when one plugin's register handler fails and another's never returns, leaving out only their tools and a tool with an invalid name, with a warning each",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const { root, auth, provider, env } = yield* asking([[said("ok")]]);
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* written(home, {
          dies: noting(["dies_tool"], "dies", "dies"),
          hangs: noting(["hangs_tool"], "hangs", "hangs"),
          bad: noting(["bad name!", "good_tool"], "bad"),
        });
        const started = yield* run(["start"], env);
        expect(started.code).toBe(0);
        expect(started.stdout).not.toContain("refused");
        expect(events(yield* launchLog(home))).toEqual(["event=spawn", "event=ready"]);
        yield* sent(home, root, "hi", "01KDVDNAZ9GMVY4WD7SY5WWXHK");
        yield* waitFor("the reply", () => provider.requests.length === 1);
        const names = toolNamesIn(provider.bodies[0]);
        expect(names).toContain("good_tool");
        expect(names).toContain("read");
        expect(names).not.toContain("dies_tool");
        expect(names).not.toContain("hangs_tool");
        expect(names).not.toContain("bad name!");
        const logs = Bun.spawnSync([
          "grep",
          "-rhE",
          "me/dies|me/hangs|bad name",
          `${home}/logs`,
          `${home}/state`,
        ]).stdout.toString();
        expect(logs).toContain("register handler of me/dies failed");
        expect(logs).toContain("register handler of me/hangs");
        expect(logs).toContain("the tool bad name! of the group notes of me/bad is left out");
      }).pipe(Effect.scoped),
    300_000,
  );
});
