import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { restrictedPreset } from "@usepico/daemon/restricted-preset";
import { authFile, called, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import { seedSettings } from "@usepico/settings/testing";
import { built, homeWith, launchLog, withoutPids } from "../test/lifecycle-process.ts";
import { sharedRelease } from "../test/release.ts";
import {
  clientOf,
  created,
  exists,
  fileText,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { bare, noting, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const events = (log: ReadonlyArray<string>) =>
  log.map((line) => line.replace(/^version=\S+ (?:pid=\d+ )?/u, ""));

const restrictedSpawns = (home: string) =>
  Effect.map(launchLog(home), (log) =>
    events(log).filter((line) => line === "event=spawn restricted=true"),
  );

const statuses = (home: string) =>
  Effect.gen(function* () {
    const client = yield* clientOf(home);
    const { output } = (yield* client.call("pico/daemon/plugins", {})) as {
      output: Record<string, unknown>;
    };
    const plugins = output.plugins as ReadonlyArray<{ package: string; status: unknown }>;
    return new Map(plugins.map((row) => [row.package, row.status]));
  }).pipe(Effect.scoped);

// The entry points agreed for a restricted start, written out so that leaving one out of the preset fails.
const entryPoints = [
  "server",
  "ui",
  "conversation-ui",
  "composer-ui",
  "markdown-ui",
  "workspaces",
  "workspaces-ui",
  "sessions",
  "pi-providers",
  "models-ui",
  "settings-ui",
  "base",
  "files-tools",
  "shell",
  "guide",
  "profiles",
].map((name) => `@usepico/${name}`);

const entriesOf = (home: string, session: string) =>
  Effect.gen(function* () {
    const client = yield* clientOf(home);
    const answer = yield* client.call("pico/transcript/read", { session, limit: 100 });
    if (answer._tag !== "Success") return yield* Effect.die(answer);
    return (answer.output as { entries: ReadonlyArray<{ kind: string; data: unknown }> }).entries;
  }).pipe(Effect.scoped);

const rows = (stdout: string, home: string) => withoutPids(stdout, home);

describe("a restricted start", () => {
  it.live(
    "runs the preset, pico/ui included, whatever pico.toml turns off, with every user plugin off for the refusal, and a restart after the clash is gone starts normally with pico/ui off again",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const toml = '[plugins."@usepico/ui"]\nenabled = false\n';
        yield* writeFile(`${home}/user/pico.toml`, toml);
        yield* written(home, { notes: noting(["read"]), quiet: bare("quiet") });
        const started = yield* run(["start"]);
        expect(started.code).toBe(0);
        expect(started.stdout).toContain('tool "read" is in both pico/files-tools and me/notes');
        expect(started.stdout).toContain("@me/notes");
        expect(started.stdout).toContain("@me/quiet");
        expect(started.stdout).not.toContain("disabled in pico.toml");
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        const restricted = yield* statuses(home);
        for (const pkg of ["@usepico/daemon", ...entryPoints, ...restrictedPreset])
          expect([pkg, restricted.get(pkg)]).toEqual([pkg, { _tag: "On" }]);
        expect(restricted.get("@usepico/automation")).toMatchObject({
          _tag: "Off",
          problem: true,
          reason: expect.stringContaining("pico runs restricted"),
        });
        expect(restricted.get("@me/notes")).toMatchObject({ _tag: "Off", problem: true });
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(toml);

        yield* written(home, { notes: noting(["read_note"]) });
        expect((yield* run(["restart"])).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        const normal = yield* statuses(home);
        expect(normal.get("@usepico/ui")).toMatchObject({
          _tag: "Off",
          reason: "disabled in pico.toml",
        });
        expect(normal.get("@me/notes")).toEqual({ _tag: "On" });
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(toml);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "follows a pico.toml that a start cannot accept, for start and for restart of a stopped pico, names the file and the problem, and leaves the bytes as they were; fixing the file and restarting starts normally",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        yield* written(home, { quiet: bare("quiet") });
        const syntax = '[plugins."@me/when"\n';
        const typed = '[plugins."@usepico/titles"]\nenabled = "yes"\n';
        const file = `${home}/user/pico.toml`;
        yield* writeFile(file, syntax);
        const started = yield* run(["start"]);
        expect(started.code).toBe(0);
        expect(rows(started.stdout, home)).toMatch(/<home>\/user\/pico\.toml: .+/u);
        expect(rows(started.stdout, home)).toContain("pico runs restricted");
        expect(yield* fileText(file)).toBe(syntax);

        yield* run(["stop"]);
        yield* writeFile(file, typed);
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(0);
        expect(rows(restarted.stdout, home)).toContain(
          '<home>/user/pico.toml: [plugins."@usepico/titles"]: enabled: invalid type: "yes", expected a boolean',
        );
        expect(yield* fileText(file)).toBe(typed);
        expect(yield* restrictedSpawns(home)).toHaveLength(2);

        const before = (yield* run(["status"])).stdout;
        const refused = yield* run(["restart"]);
        expect(refused.code).toBe(78);
        expect(refused.stderr).toContain("usepico: pico was not restarted and keeps running\n");
        expect((yield* run(["status"])).stdout).toBe(before);

        yield* writeFile(file, "");
        expect((yield* run(["restart"])).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(2);
        expect((yield* statuses(home)).get("@usepico/automation")).toEqual({ _tag: "On" });
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "answers a message in a new session with the model's reply and runs the model's bash call",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { home, run } = yield* homeWith(built, "plain", shared());
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        const marker = `${root}/marker`;
        const provider = fakeAnthropic([
          [called("c1", "bash", { command: `touch ${marker}` })],
          [said("Marker made.")],
        ]);
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        expect((yield* run(["start"], env)).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        const session = "01KDVDNA006WS0A7AS7VS1T4RS";
        expect(yield* created(home, session, root)).toMatchObject({ _tag: "Success" });
        const client = yield* clientOf(home);
        yield* client.call("pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWXRS",
          text: "make the marker",
        });
        const end = (yield* Clock.currentTimeMillis) + 60_000;
        let entries = yield* entriesOf(home, session);
        while (
          !entries.some(({ kind }) => kind === "run-end") &&
          (yield* Clock.currentTimeMillis) < end
        ) {
          yield* Effect.sleep("100 millis");
          entries = yield* entriesOf(home, session);
        }
        expect(yield* exists(marker)).toBe(true);
        expect(provider.requests).toHaveLength(2);
        expect(
          entries
            .filter(({ kind }) => kind === "model-result" || kind === "run-end")
            .map(({ kind, data }) => ({ kind, data })),
        ).toEqual([
          { kind: "model-result", data: expect.objectContaining({ _tag: "Reply" }) },
          {
            kind: "model-result",
            data: expect.objectContaining({
              content: [{ type: "text", text: "Marker made." }],
            }),
          },
          { kind: "run-end", data: { _tag: "Done" } },
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
