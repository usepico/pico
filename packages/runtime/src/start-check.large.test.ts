import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { seedSettings } from "@usepico/settings/testing";
import {
  authFile,
  called,
  fakeAnthropic,
  type Reply,
  said,
  serve,
} from "@usepico/pi-providers/testing";
import { built, homeWith, launchLog, withoutPids } from "../test/lifecycle-process.ts";
import {
  clientOf,
  created,
  createdOutcome,
  fileText,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { sharedRelease } from "../test/release.ts";
import { type Folder, manifest, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const message = 'tool "read" is in both pico/files-tools and me/notes';

const reporting = (problem: boolean, hangingCleanup = false): Folder => ({
  "package.json": manifest("@me/notes"),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hooks, KernelApi, Plugin, PluginName } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/notes", {}), {
  setup: () =>
    ${hangingCleanup ? "Effect.andThen(Effect.addFinalizer(() => Effect.never), " : ""}${
      problem
        ? `Hooks.on(
      KernelApi.hooks["start-check"],
      ({ problems }) =>
        Effect.succeed({
          problems: [
            ...problems,
            {
              plugins: [PluginName.make("pico/files-tools"), PluginName.make("me/notes")],
              message: ${JSON.stringify(message)},
            },
          ],
        }),
      { stage: "extend" },
    )`
        : "Effect.void"
    }${hangingCleanup ? ")" : ""},
});
`,
});

// Each import of this plugin appends the pid of the daemon that ran it.
const importing: Folder = {
  "package.json": manifest("@me/imports"),
  "src/index.ts": `import { appendFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
appendFileSync(import.meta.dirname + "/../imports", process.pid + "\\n");
export default Plugin.define(Plugin.api("me/imports", {}), { setup: () => Effect.void });
`,
};

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const events = (log: ReadonlyArray<string>) =>
  log.map((line) => line.replace(/^version=\S+ (?:pid=\d+ )?/u, ""));

const waitFor = <A>(what: string, read: () => A | undefined) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    while ((yield* Clock.currentTimeMillis) < end) {
      const found = read();
      if (found !== undefined) return found;
      yield* Effect.sleep("50 millis");
    }
    return yield* Effect.die(`timed out waiting for ${what}`);
  });

describe("a start that a plugin refuses", () => {
  it.live(
    "runs again with only pico's own plugins, which lists the user plugins as off with the problem, loads none of them, and a restart after the fix starts them all, without a second restricted start",
    () =>
      Effect.gen(function* () {
        const { home, run, status } = yield* homeWith(built, "plain", shared());
        yield* written(home, { notes: reporting(true), imports: importing });
        const started = yield* run(["start"]);
        expect(started.code).toBe(0);
        const shown = withoutPids(started.stdout, home).replace(
          /version \S+/u,
          "version <version>",
        );
        const [, all, own] =
          /pico is running: launcher pid <pid>, daemon pid <pid>, version <version>\n(\d+) plugins are off:\n {2}@me\/imports, @me\/notes, (\d+) of pico's own plugins\n/u.exec(
            shown,
          ) ?? [];
        expect(Number(all)).toBe(2 + Number(own));
        expect(Number(own)).toBeGreaterThan(30);
        expect(shown).toContain(
          [
            "    pico runs restricted because its normal start failed. Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again:",
            "    - Normal start 1 exited with code 79 before it was ready:",
            `      - ${message}`,
            "    Everything the daemon printed is in logs/launcher.log.",
            "",
          ].join("\n"),
        );
        expect(events(yield* launchLog(home))).toEqual([
          "event=spawn",
          "event=exit code=79",
          "event=spawn restricted=true",
          "event=ready",
        ]);
        const imports = (yield* fileText(`${home}/user/plugins/imports/imports`))
          .trim()
          .split("\n");
        expect(imports).toHaveLength(1);
        expect(Number(imports[0])).not.toBe(status().launcher?.daemon?.pid);

        yield* written(home, { notes: reporting(false) });
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(0);
        expect(restarted.stdout).not.toContain("off");
        expect(
          events(yield* launchLog(home)).filter((line) => line.includes("restricted")),
        ).toEqual(["event=spawn restricted=true"]);
        expect(
          (yield* fileText(`${home}/user/plugins/imports/imports`)).trim().split("\n"),
        ).toHaveLength(2);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "starts the next daemon normally after the restricted one is killed, which is refused again and ends in restricted again",
    () =>
      Effect.gen(function* () {
        const { home, run, status } = yield* homeWith(built, "plain", shared());
        yield* written(home, { notes: reporting(true) });
        expect((yield* run(["start"])).code).toBe(0);
        const restricted = status().launcher?.daemon?.pid;
        if (restricted === undefined) throw new Error("the restricted daemon has no pid");
        process.kill(restricted, "SIGKILL");
        const log = yield* waitFor("the second restricted start", () => {
          const lines = events(
            Bun.spawnSync(["cat", `${home}/state/launch.log`])
              .stdout.toString()
              .split("\n")
              .filter(Boolean)
              .map((line) => line.replace(/^\S+ /u, "")),
          );
          return lines.filter((line) => line === "event=ready").length === 2 ? lines : undefined;
        });
        expect(log).toEqual([
          "event=spawn",
          "event=exit code=79",
          "event=spawn restricted=true",
          "event=ready",
          "event=exit signal=9",
          "event=spawn",
          "event=exit code=79",
          "event=spawn restricted=true",
          "event=ready",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "keeps a run that was open when a restart of the daemon, made by its action, came up without user plugins, paused until a message comes, then goes on and the model uses a tool of pico there",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { home, run, status } = yield* homeWith(built, "plain", shared());
        yield* written(home, { notes: reporting(false) });
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* writeFile(`${root}/fact.txt`, "the answer is 42\n");
        yield* writeFile(`${root}/second.txt`, "the second fact is 7\n");
        const replies: Array<Reply> = [[called("toolu_1", "read", { path: `${root}/fact.txt` })]];
        const provider = fakeAnthropic(replies);
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
        expect((yield* run(["start"], env)).code).toBe(0);
        const session = "01KDVDNA006WS0A7AS7VS1T4TR";
        expect(yield* created(home, session, root)).toStrictEqual(createdOutcome);
        const client = yield* clientOf(home);
        yield* client.call("pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWXHK",
          text: "What is in fact.txt?",
        });
        yield* waitFor("the second model request, which waits", () =>
          provider.requests.length === 2 ? true : undefined,
        );
        replies[2] = [called("toolu_2", "read", { path: `${root}/second.txt` })];
        replies[3] = [said("It is 42 and 7.")];

        yield* written(home, { notes: reporting(true) });
        yield* client.call("pico/daemon/restart", {});
        yield* waitFor("the restricted daemon", () =>
          Bun.file(`${home}/state/launch.log`).size > 0 &&
          status().launcher?.daemon?.ready === true &&
          Bun.spawnSync(["grep", "-c", "restricted=true", `${home}/state/launch.log`])
            .stdout.toString()
            .trim() === "1"
            ? true
            : undefined,
        );
        const entriesOf = (kind: string) =>
          Effect.flatMap(clientOf(home), (after) =>
            after.call("pico/transcript/read", {
              session,
              where: { _tag: "In", field: "kind", values: [kind] },
            }),
          ).pipe(Effect.scoped);
        const runEnds = () => entriesOf("run-end");
        const count = (entries: unknown, kind: string) =>
          json(entries).split(`"kind":"${kind}"`).length - 1;
        yield* Effect.sleep("5 seconds");
        expect(count(yield* runEnds(), "run-end")).toBe(0);
        expect(provider.requests).toHaveLength(2);
        const sent = yield* Effect.scoped(
          Effect.flatMap(clientOf(home), (after) =>
            after.call("pico/loop/send", {
              session,
              id: "01KDVDNAZ9GMVY4WD7SY5WWXHM",
              text: "Go on.",
            }),
          ),
        );
        expect(sent._tag).toBe("Success");
        let ends = "";
        const end = (yield* Clock.currentTimeMillis) + 90_000;
        while (!ends.includes("Done") && (yield* Clock.currentTimeMillis) < end) {
          yield* Effect.sleep("200 millis");
          ends = json(yield* Effect.orElseSucceed(runEnds(), () => null));
        }
        expect(ends).toContain("Done");
        expect(count(yield* runEnds(), "run-end")).toBe(1);
        expect(count(yield* entriesOf("run-start"), "run-start")).toBe(1);
        expect(provider.requests).toHaveLength(4);
        const last = json(provider.bodies.at(-1));
        expect(last).toContain("the answer is 42");
        expect(last).toContain("the second fact is 7");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "ends with exit 79 and starts the restricted daemon when a plugin's cleanup never returns",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        yield* written(home, { notes: reporting(true, true) });
        const started = yield* run(["start"]);
        expect(started.code).toBe(0);
        expect(started.stdout).toContain(message);
        expect(events(yield* launchLog(home))).toEqual([
          "event=spawn",
          "event=exit code=79",
          "event=spawn restricted=true",
          "event=ready",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  // The store of pico/profiles cannot be opened when its database file is a directory.
  const withBrokenProfiles = (home: string) =>
    writeFile(`${home}/data/@usepico/profiles/profiles.db/keep`, "");

  it.live(
    "does not run when pico/profiles is on but its setup fails, also with a user plugin installed or @usepico/daemon turned off: usepico start exits 79 and names pico/profiles and the reason, the launcher gives up after one restricted start and no daemon is left",
    () =>
      Effect.gen(function* () {
        for (const [folders, toml] of [
          [{}, ""],
          [{ notes: reporting(false) }, ""],
          [{}, '[plugins."@usepico/daemon"]\nenabled = false\n'],
        ] as const) {
          const { home, run, status } = yield* homeWith(built, "plain", shared());
          yield* written(home, folders);
          yield* writeFile(`${home}/user/pico.toml`, toml);
          yield* withBrokenProfiles(home);
          const started = yield* run(["start"]);
          expect(started.code).toBe(79);
          expect(started.stderr).toContain(
            "pico/profiles is on but did not start: its setup failed:",
          );
          expect(started.stderr).toContain(
            "pico does not run without it, so that no session gets a tool its profile denies.",
          );
          expect(events(yield* launchLog(home))).toEqual([
            "event=spawn",
            "event=exit code=79",
            "event=spawn restricted=true",
            "event=exit code=79",
          ]);
          expect(status().launcher).toBeNull();
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "starts normally when pico.toml turns pico/profiles off, or turns off @usepico/tools, which pico/profiles requires, though its setup would fail",
    () =>
      Effect.gen(function* () {
        for (const toml of [
          '[plugins."@usepico/profiles"]\nenabled = false\n',
          '[plugins."@usepico/tools"]\nenabled = false\n',
        ]) {
          const { home, run } = yield* homeWith(built, "plain", shared());
          yield* withBrokenProfiles(home);
          yield* writeFile(`${home}/user/pico.toml`, toml);
          const started = yield* run(["start"]);
          expect(started.code).toBe(0);
          expect(events(yield* launchLog(home))).toEqual(["event=spawn", "event=ready"]);
        }
      }).pipe(Effect.scoped),
    300_000,
  );
});
