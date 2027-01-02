import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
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

const restrictedOf = (home: string) =>
  Effect.gen(function* () {
    const client = yield* clientOf(home);
    const { output } = (yield* client.call("pico/daemon/plugins", {})) as unknown as {
      output: {
        restricted: {
          id: string;
          failures: ReadonlyArray<unknown>;
          home: string;
          log: string;
        } | null;
      };
    };
    return output.restricted;
  }).pipe(Effect.scoped);

// The plugins added to the restricted preset so that a session from a normal start keeps what they do to its requests.
const agreed = ["instructions", "rewind", "rewind-ui", "compaction", "completion"];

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
  "hold-runs",
  "restricted-ui",
  "profiles",
  ...agreed,
].map((name) => `@usepico/${name}`);

const entriesOf = (home: string, session: string) =>
  Effect.gen(function* () {
    const client = yield* clientOf(home);
    const answer = yield* client.call("pico/transcript/read", { session, limit: 100 });
    if (answer._tag !== "Success") return yield* Effect.die(answer);
    return (
      answer.output as { entries: ReadonlyArray<{ seq: number; kind: string; data: unknown }> }
    ).entries;
  }).pipe(Effect.scoped);

const idOf = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WWX${String(n).padStart(2, "0")}`;

const runEnds = (entries: ReadonlyArray<{ kind: string }>) =>
  entries.filter(({ kind }) => kind === "run-end").length;

const untilRunEnds = (home: string, session: string, count: number) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    let entries = yield* entriesOf(home, session);
    while (runEnds(entries) < count && (yield* Clock.currentTimeMillis) < end) {
      yield* Effect.sleep("100 millis");
      entries = yield* entriesOf(home, session);
    }
    expect(runEnds(entries)).toBe(count);
    return entries;
  });

const turn = (home: string, session: string, n: number, text: string) =>
  Effect.gen(function* () {
    const before = runEnds(yield* entriesOf(home, session));
    const client = yield* clientOf(home);
    yield* client.call("pico/loop/send", { session, id: idOf(n), text });
    return yield* untilRunEnds(home, session, before + 1);
  }).pipe(Effect.scoped);

const call = (home: string, action: string, input: Schema.Json) =>
  Effect.flatMap(clientOf(home), (client) =>
    client.call(action, input, { timeout: Duration.seconds(60) }),
  ).pipe(Effect.scoped);

const loopKinds = (entries: ReadonlyArray<{ kind: string }>) =>
  entries.map(({ kind }) => kind).filter((kind) => kind !== "completion");

const asText = (value: unknown) => JSON.stringify(value);

const messagesOf = (body: unknown) => (body as { messages: ReadonlyArray<unknown> }).messages;

describe("a restricted start", () => {
  it.live(
    "runs the preset, pico/ui included, whatever pico.toml turns off, with every user plugin off for the refusal, and a restart after the clash is gone starts normally with pico/ui off again",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const toml = ["ui", ...agreed]
          .map((name) => `[plugins."@usepico/${name}"]\nenabled = false\n`)
          .join("\n");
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
        expect(restricted.get("@usepico/ask")).toMatchObject({
          _tag: "Off",
          problem: true,
          reason: expect.stringContaining("pico runs restricted"),
        });
        expect(restricted.get("@me/notes")).toMatchObject({ _tag: "Off", problem: true });
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(toml);
        expect(yield* restrictedOf(home)).toMatchObject({
          id: expect.stringMatching(/.+/u),
          failures: [
            {
              restricted: false,
              problems: [
                expect.stringContaining('tool "read" is in both pico/files-tools and me/notes'),
              ],
            },
          ],
          home,
          log: `${home}/logs/launcher.log`,
        });

        yield* written(home, { notes: noting(["read_note"]) });
        expect((yield* run(["restart"])).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        const normal = yield* statuses(home);
        expect(normal.get("@usepico/ui")).toMatchObject({
          _tag: "Off",
          reason: "disabled in pico.toml",
        });
        expect(yield* restrictedOf(home)).toBeNull();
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
        expect(withoutPids(started.stdout, home)).toMatch(
          /<home>\/user\/pico\.toml: .*at line 1, column 20/u,
        );
        expect(withoutPids(started.stdout, home)).toContain("pico runs restricted");
        expect(yield* fileText(file)).toBe(syntax);
        const firstId = (yield* restrictedOf(home))?.id;
        expect(firstId).toBeDefined();

        yield* run(["stop"]);
        yield* writeFile(file, typed);
        const restarted = yield* run(["restart"]);
        expect(restarted.code).toBe(0);
        expect(withoutPids(restarted.stdout, home)).toContain(
          '<home>/user/pico.toml: [plugins."@usepico/titles"]: enabled: invalid type: "yes", expected a boolean',
        );
        expect(yield* fileText(file)).toBe(typed);
        expect(yield* restrictedSpawns(home)).toHaveLength(2);
        expect((yield* restrictedOf(home))?.id).not.toBe(firstId);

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
        const entries = yield* untilRunEnds(home, session, 1);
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

  it.live(
    "holds every run that was going at a restricted start until a message reaches its session, and the next normal start runs them",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { home, run } = yield* homeWith(built, "plain", shared());
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        const [alpha, delta, job, gamma] = [1, 2, 3, 4].map(
          (n) => `01KDVDNA006WS0A7AS7VS1T4R${n}`,
        ) as [string, string, string, string];
        let deltaWaits = true;
        // A request the script has no reply for waits until it is aborted.
        const hang = undefined as never;
        const provider = fakeAnthropic((body) => {
          const all = asText(messagesOf(body));
          if (all.includes("[from pico/jobs]")) return [said("noted the job")];
          if (all.includes("run the job"))
            return all.includes("tool_result")
              ? [said("job started")]
              : [called("c1", "bash", { command: "sleep 45; echo finished", title: "Wait" })];
          if (all.includes("alpha second")) return [said("alpha answered")];
          if (all.includes("delta first")) return deltaWaits ? hang : [said("delta answered")];
          if (all.includes("gamma first")) return [said("gamma answered")];
          return hang;
        });
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
        const send = (session: string, n: number, text: string) =>
          Effect.flatMap(clientOf(home), (client) =>
            client.call("pico/loop/send", { session, id: idOf(n), text }),
          ).pipe(Effect.scoped);
        const textsOf = (body: unknown) =>
          messagesOf(body).map((message) => asText(message).match(/"text":"([^"]*)"/u)?.[1]);

        expect((yield* run(["start"], env)).code).toBe(0);
        for (const session of [alpha, delta, job])
          expect(yield* created(home, session, root)).toMatchObject({ _tag: "Success" });
        yield* send(alpha, 1, "alpha first");
        yield* send(delta, 2, "delta first");
        yield* send(job, 3, "run the job");
        yield* untilRunEnds(home, job, 1);
        expect(provider.requests).toHaveLength(4);
        yield* run(["stop"]);

        yield* writeFile(`${home}/user/pico.toml`, '[plugins."@usepico/shell"]\nenabled = false\n');
        yield* written(home, { notes: noting(["read"]) });
        expect((yield* run(["start"], env)).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        const restricted = yield* statuses(home);
        expect(restricted.get("@usepico/hold-runs")).toEqual({ _tag: "On" });
        expect(restricted.get("@usepico/shell")).toEqual({ _tag: "On" });
        const before = yield* Effect.forEach([alpha, delta, job], (id) => entriesOf(home, id));

        yield* Effect.sleep("35 seconds");
        const during = yield* Effect.forEach([alpha, delta, job], (id) => entriesOf(home, id));
        expect(provider.requests).toHaveLength(4);
        expect(during[0]).toEqual(before[0]);
        expect(during[1]).toEqual(before[1]);
        const [, , jobDuring] = during;
        expect(jobDuring?.slice(-2).map(({ kind }) => kind)).toEqual(["input", "run-start"]);
        expect(jobDuring?.at(-2)?.data).toMatchObject({ from: "pico/jobs", notice: true });

        yield* send(alpha, 4, "alpha second");
        yield* untilRunEnds(home, alpha, 1);
        expect(textsOf(provider.requests.at(-1)?.body)).toEqual(["alpha first", "alpha second"]);
        expect(provider.requests).toHaveLength(5);

        expect(yield* created(home, gamma, root)).toMatchObject({ _tag: "Success" });
        yield* send(gamma, 5, "gamma first");
        yield* untilRunEnds(home, gamma, 1);
        expect(provider.requests).toHaveLength(6);
        expect(yield* entriesOf(home, job)).toEqual(jobDuring);
        expect(yield* entriesOf(home, delta)).toEqual(before[1]);

        deltaWaits = false;
        yield* written(home, { notes: noting(["read_note"]) });
        expect((yield* run(["restart"], env)).code).toBe(0);
        expect(yield* restrictedSpawns(home)).toHaveLength(1);
        expect((yield* statuses(home)).get("@usepico/hold-runs")).toMatchObject({
          _tag: "Off",
        });
        const deltaEnds = yield* untilRunEnds(home, delta, 1);
        const jobEnds = yield* untilRunEnds(home, job, 2);
        expect(loopKinds(deltaEnds).slice(-3)).toEqual(["resume", "model-result", "run-end"]);
        expect(loopKinds(jobEnds).slice(-3)).toEqual(["resume", "model-result", "run-end"]);
        expect(provider.requests.slice(6).map(({ body }) => textsOf(body).at(-1))).toContainEqual(
          expect.stringContaining("[from pico/jobs]"),
        );
      }).pipe(Effect.scoped),
    600_000,
  );

  const earlierSession = (
    prepare: (home: string, session: string, n: number) => Effect.Effect<unknown, unknown, never>,
  ) =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      const { home, run } = yield* homeWith(built, "plain", shared());
      const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
      yield* seedSettings(`${home}/data/@usepico/settings`, {
        "pico/pi-providers/authFile": auth,
      });
      yield* writeFile(`${root}/work/AGENTS.md`, "Answer in haiku.\n");
      const provider = fakeAnthropic((body) => [
        said(
          asText(body).includes("Write a summary of the conversation above")
            ? "Summary: the first question was settled."
            : `reply to ${asText(messagesOf(body).at(-1)).match(/"text":"([^"]*)"/u)?.[1]}`,
        ),
      ]);
      const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
      expect((yield* run(["start"], env)).code).toBe(0);
      expect(yield* restrictedSpawns(home)).toHaveLength(0);

      const sessions = ["01KDVDNA006WS0A7AS7VS1T4R1", "01KDVDNA006WS0A7AS7VS1T4R2"] as const;
      for (const [at, session] of sessions.entries()) {
        expect(yield* created(home, session, `${root}/work`)).toMatchObject({ _tag: "Success" });
        yield* prepare(home, session, at * 10);
      }

      yield* turn(home, sessions[0], 91, "one more");
      const normal = provider.requests.at(-1)?.body;
      const seen = provider.requests.length;

      yield* run(["stop"]);
      yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
      expect((yield* run(["start"], env)).code).toBe(0);
      expect(yield* restrictedSpawns(home)).toHaveLength(1);
      yield* turn(home, sessions[1], 91, "one more");
      expect(provider.requests).toHaveLength(seen + 1);
      const restricted = provider.requests.at(-1)?.body;
      expect(messagesOf(restricted)).toEqual(messagesOf(normal));
      return { home, session: sessions[1], restricted };
    });

  const withdrawn = "WITHDRAWN-MESSAGE";

  it.live(
    "after a rewind, a restricted start sends the messages a normal start sends: the withdrawn one is out and AGENTS.md is in",
    () =>
      Effect.gen(function* () {
        const { restricted } = yield* earlierSession((home, session, n) =>
          Effect.gen(function* () {
            yield* turn(home, session, n + 1, "first question");
            const entries = yield* turn(home, session, n + 2, withdrawn);
            const input = entries.filter(({ kind }) => kind === "input").at(-1);
            const before = entries.filter(({ seq }) => seq < (input?.seq ?? 0)).at(-1);
            expect(
              yield* call(home, "pico/rewind/to", {
                session,
                id: idOf(n + 3),
                after: before?.seq ?? 0,
              }),
            ).toMatchObject({ output: { _tag: "Rewound" } });
          }),
        );
        expect(asText(messagesOf(restricted))).toContain("first question");
        expect(asText(messagesOf(restricted))).not.toContain(withdrawn);
        expect(asText(restricted)).toContain("Answer in haiku.");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "after a compaction, a restricted start sends the summary and what came after, as a normal start does, and the compaction works without pico/stats",
    () =>
      Effect.gen(function* () {
        const { home, session, restricted } = yield* earlierSession((home, session, n) =>
          Effect.gen(function* () {
            yield* turn(home, session, n + 1, "first question");
            yield* turn(home, session, n + 2, "second question");
            expect(yield* call(home, "pico/compaction/compact", { session })).toMatchObject({
              output: { _tag: "Compacted" },
            });
            yield* turn(home, session, n + 4, "later question");
          }),
        );
        expect(asText(messagesOf(restricted))).toContain("Summary: the first question");
        expect(asText(messagesOf(restricted))).not.toContain('first question"');
        expect(asText(messagesOf(restricted))).toContain("later question");

        const compactions = () =>
          Effect.map(entriesOf(home, session), (entries) =>
            entries.filter(
              ({ kind, data }) =>
                kind === "completion" && (data as { purpose: string }).purpose === "compaction",
            ),
          );
        expect(yield* compactions()).toHaveLength(1);
        expect(yield* call(home, "pico/compaction/compact", { session })).toMatchObject({
          output: { _tag: "Compacted" },
        });
        expect(yield* compactions()).toHaveLength(2);
      }).pipe(Effect.scoped),
    300_000,
  );
});
