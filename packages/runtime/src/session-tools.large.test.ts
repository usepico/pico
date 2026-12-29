import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  authFile,
  called,
  fakeAnthropic,
  said,
  serve,
  systemIn,
  toolNamesIn,
} from "@usepico/pi-providers/testing";
import { seedSettings } from "@usepico/settings/testing";
import { built, homeWith } from "../test/lifecycle-process.ts";
import { sharedRelease } from "../test/release.ts";
import { type Client } from "@usepico/server/client";
import { clientOf, created, tempDir, writeFile } from "../test/runtime-process.ts";
import { type Folder, manifest, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const PARENT = "01KDVDNA006WS0A7AS7VS1T4TR";
const input = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WWX${String(n).padStart(2, "0")}`;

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
      (all) =>
        Effect.succeed([
          ...all,
          { name: "me/limited", allow: ["pico/files-tools/read", "pico/session-tools/spawn"] },
        ]),
      { stage: "extend" },
    ),
});
`,
};

// Kills the daemon with SIGKILL where the file kill-at in the home says, once the tool session_spawn
// has been called: before an action, or in the spawned hook before or after the other handlers.
const killer = (home: string): Folder => ({
  "package.json": manifest("@me/killer"),
  "src/index.ts": `import * as fs from "node:fs";
import * as Effect from "effect/Effect";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { SessionsApi } from "@usepico/sessions/api";

const file = ${JSON.stringify(`${home}/kill-at`)};
let armed = false;
const where = (): any => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const kill = () => {
  fs.unlinkSync(file);
  return Effect.andThen(Effect.sync(() => process.kill(process.pid, "SIGKILL")), Effect.never);
};
const sessionOf = (input: unknown): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, "session") : undefined;

export default Plugin.define(Plugin.api("me/killer", {}), {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => {
          const at = where();
          if (value.call.action === "pico/session-tools/spawn") armed = true;
          if (at === null || !armed || at.action !== value.call.action) return Effect.succeed(value);
          const session = sessionOf(value.decision._tag === "Continue" ? value.decision.input : undefined);
          if (at.session === "child" && session === at.parent) return Effect.succeed(value);
          if (at.session === "parent" && session !== at.parent) return Effect.succeed(value);
          return Effect.as(kill(), value);
        },
        { stage: "extend" },
      );
      for (const stage of ["init", "final"] as const) {
        yield* Hooks.on(
          SessionsApi.hooks.spawned,
          (value) => (where()?.hook === stage ? Effect.as(kill(), value) : Effect.succeed(value)),
          { stage },
        );
      }
    }),
});
`,
});

const isChild = (body: unknown) =>
  systemIn(body).some((part) => String(part).startsWith("# Sub-agent"));

const messagesOf = (body: unknown) =>
  (body as { messages?: ReadonlyArray<{ role?: string; content?: unknown }> }).messages ?? [];

// A job report that lands while the tool runs follows the result as a message of its own, so the result is
// not always the last message.
const carriesResult = (body: unknown) => {
  const messages = messagesOf(body);
  return messages
    .slice(messages.findLastIndex(({ role }) => role === "assistant") + 1)
    .some(
      ({ content }) =>
        Array.isArray(content) && content.some((part) => part?.type === "tool_result"),
    );
};

interface Plan {
  tool: string;
  input: unknown;
}

const textOfMessage = (message: { content?: unknown } | undefined) => {
  const content = message?.content;
  return typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
      : "";
};

const lastText = (body: unknown) => textOfMessage(messagesOf(body).at(-1));

// A job report can land after the input the parent has to answer, so the input is not always the last message.
const unansweredGo = (body: unknown) => {
  const messages = messagesOf(body);
  return messages
    .slice(messages.findLastIndex(({ role }) => role === "assistant") + 1)
    .map(textOfMessage)
    .find((text) => text.startsWith("go "));
};

// The parent calls the tool in plan as often as plan.calls says, and says done after each result; a
// child says ok.
const world = (plan: Plan) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
    const handled = new Set<string>();
    const provider = fakeAnthropic((body) => {
      if (isChild(body)) return [said("ok")];
      const go = unansweredGo(body);
      if (carriesResult(body) || go === undefined || handled.has(go)) return [said("done")];
      handled.add(go);
      return [called(`call_${handled.size}`, plan.tool, plan.input)];
    });
    const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
    return { root, auth, provider, env };
  });

const waitFor = (what: string, read: () => boolean) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    while ((yield* Clock.currentTimeMillis) < end) {
      if (read()) return;
      yield* Effect.sleep("100 millis");
    }
    return yield* Effect.die(`timed out waiting for ${what}`);
  });

const success = (outcome: { readonly _tag: string }) =>
  Schema.is(Schema.TaggedStruct("Success", { output: Schema.Unknown }))(outcome)
    ? outcome.output
    : Effect.runSync(Effect.die(`the call did not succeed: ${json(outcome)}`));

const ids = (client: Client) =>
  Effect.map(client.call("pico/transcript/list", {}), (outcome) =>
    (success(outcome) as ReadonlyArray<{ id: string }>).map(({ id }) => id),
  );

// A job that ended stays listed, so waiting for no running one is waiting for every job to end.
const untilJobsEnded = (client: Client, session: string) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    while (true) {
      const { jobs } = success(yield* client.call("pico/jobs/list", { session })) as {
        jobs: ReadonlyArray<{ state: string }>;
      };
      if (jobs.every(({ state }) => state !== "running")) return;
      if ((yield* Clock.currentTimeMillis) >= end)
        return yield* Effect.die("timed out waiting for the jobs of the session to end");
      yield* Effect.sleep("100 millis");
    }
  });

const titlesOf = (client: Client, session: string) =>
  Effect.gen(function* () {
    const out = yield* client.call("pico/transcript/read", {
      session,
      where: { _tag: "In", field: "kind", values: ["title"] },
    });
    const { entries } = success(out) as { entries: ReadonlyArray<{ data: { title: string } }> };
    return entries.map(({ data }) => data.title);
  });

const listedTitle = (client: Client, session: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const lists = yield* client.subscribe("pico/titles/list", {});
      const head = yield* Stream.runHead(
        Stream.filter(lists, (list) =>
          (list as ReadonlyArray<{ session: string; title: string | null }>).some(
            (row) => row.session === session && row.title !== null,
          ),
        ),
      );
      return head._tag === "Some"
        ? (head.value as ReadonlyArray<{ session: string; title: string }>).find(
            (row) => row.session === session,
          )?.title
        : undefined;
    }),
  );

const sendInput = (client: Client, n: number) =>
  client.call("pico/loop/send", { session: PARENT, id: input(n), text: `go ${n}` });

describe("session_spawn on a release", () => {
  it.live(
    "gives a restricted parent's child the parent's limits whichever way it is spawned, the title the model gave, refuses what cannot start and leaves nothing, and a failed inheritance stays failed after a restart",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const plan: Plan = { tool: "session_spawn", input: {} };
        const { root, auth, provider, env } = yield* world(plan);
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* written(home, { profiling });
        expect((yield* run(["start"], env)).code).toBe(0);
        expect(((yield* created(home, PARENT, root)) as { _tag: string })._tag).toBe("Success");
        const client = yield* clientOf(home);
        yield* client.call("pico/profiles/assign", { session: PARENT, profile: "me/limited" });
        let turn = 0;
        const answered = () =>
          provider.bodies.filter((body) => !isChild(body) && carriesResult(body)).length;
        const toolCall = (call: Record<string, unknown>) =>
          Effect.gen(function* () {
            const before = answered();
            plan.input = { prompt: "Find it", cwd: root, ...call };
            turn += 1;
            yield* sendInput(client, turn);
            yield* waitFor("the tool result", () => answered() > before);
            const resultBody = provider.bodies
              .filter((body) => !isChild(body) && carriesResult(body))
              .at(-1);
            return json(resultBody);
          });
        const childOf = (prompt: string) =>
          provider.bodies.find((body) => isChild(body) && json(body).includes(prompt));
        const childWaited = (prompt: string) =>
          Effect.gen(function* () {
            yield* waitFor(
              `the request of the child that works on ${prompt}`,
              () => childOf(prompt) !== undefined,
            );
            return childOf(prompt);
          });

        const before0 = yield* ids(client);
        yield* toolCall({ title: "Find the login timeout", prompt: "task-login" });
        const [first] = (yield* ids(client)).filter((id) => !before0.includes(id));
        if (first === undefined) return yield* Effect.die("no child");
        expect(toolNamesIn(yield* childWaited("task-login"))).toStrictEqual([
          "read",
          "session_spawn",
        ]);
        expect(yield* listedTitle(client, first)).toBe("Find the login timeout");
        expect(
          provider.titleRequests.filter(({ body }) => json(body).includes("task-login")),
        ).toHaveLength(0);

        const spawned = success(
          yield* client.call("pico/sessions/spawn", {
            prompt: "task-script",
            cwd: root,
            session: PARENT,
          }),
        ) as { _tag: string; session: string };
        expect(spawned._tag).toBe("Spawned");
        expect(toolNamesIn(yield* childWaited("task-script"))).toStrictEqual([
          "read",
          "session_spawn",
        ]);
        expect(success(yield* client.call("pico/profiles/of", { session: spawned.session }))).toBe(
          "me/limited",
        );

        const before9 = yield* ids(client);
        yield* toolCall({ title: " a\nb ", prompt: "task-ab" });
        const [ninth] = (yield* ids(client)).filter((id) => !before9.includes(id));
        if (ninth === undefined) return yield* Effect.die("no child for the title");
        expect(yield* titlesOf(client, ninth)).toStrictEqual(["a b"]);

        const before6 = yield* ids(client);
        yield* untilJobsEnded(client, PARENT);
        const jobs6 = json(success(yield* client.call("pico/jobs/list", { session: PARENT })));
        const refused = yield* toolCall({ title: "x", profile: "nope" });
        expect(refused).toContain("No profile is named nope. Known profiles: me/limited.");
        expect(yield* ids(client)).toStrictEqual(before6);
        expect(json(success(yield* client.call("pico/jobs/list", { session: PARENT })))).toBe(
          jobs6,
        );

        const models = success(yield* client.call("pico/models/list", {})) as ReadonlyArray<{
          provider: string;
          model: string;
        }>;
        const other = models.find(
          ({ provider, model }) => provider === "anthropic" && model !== "claude-fable-5",
        );
        if (other === undefined) return yield* Effect.die("no other model");
        const unknown = yield* toolCall({
          title: "x",
          model: { provider: "anthropic", model: "claude-nope-9" },
        });
        expect(unknown).toContain("claude-nope-9");
        expect(yield* ids(client)).toStrictEqual(before6);
        yield* toolCall({
          title: "Other model",
          prompt: "task-other-model",
          model: { provider: other.provider, model: other.model },
        });
        expect(((yield* childWaited("task-other-model")) as { model: string }).model).toBe(
          other.model,
        );
        expect(((yield* childWaited("task-login")) as { model: string }).model).toBe(
          "claude-fable-5",
        );

        yield* untilJobsEnded(client, PARENT);
        const sessionsBefore = yield* ids(client);
        const childRequestsBefore = provider.bodies.filter(isChild).length;
        const database = new Database(`${home}/data/@usepico/profiles/profiles.db`);
        database.run(
          "CREATE TRIGGER full BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'disk full'); END",
        );
        database.close();
        const failed = yield* client.call("pico/sessions/spawn", {
          prompt: "x",
          cwd: root,
          session: PARENT,
        });
        expect(failed._tag).not.toBe("Success");
        expect(yield* ids(client)).toStrictEqual(sessionsBefore);
        expect(provider.bodies.filter(isChild)).toHaveLength(childRequestsBefore);
        expect((yield* run(["restart"], env)).code).toBe(0);
        const again = yield* clientOf(home);
        yield* Effect.sleep("3 seconds");
        expect(yield* ids(again)).toStrictEqual(sessionsBefore);
        expect(provider.bodies.filter(isChild)).toHaveLength(childRequestsBefore);
      }).pipe(Effect.scoped),
    600_000,
  );
});

const off = (...plugins: ReadonlyArray<string>) =>
  plugins.map((plugin) => `[plugins."@usepico/${plugin}"]\nenabled = false\n`).join("\n");

// A home whose pico.toml is toml, with an unrestricted parent that calls session_spawn once on its input.
const unrestricted = (toml: string, call: Record<string, unknown>) =>
  Effect.gen(function* () {
    const { home, run } = yield* homeWith(built, "plain", shared());
    const plan: Plan = { tool: "session_spawn", input: {} };
    const { root, auth, provider, env } = yield* world(plan);
    yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi-providers/authFile": auth });
    yield* written(home, { profiling });
    yield* writeFile(`${home}/user/pico.toml`, toml);
    expect((yield* run(["start"], env)).code).toBe(0);
    expect(((yield* created(home, PARENT, root)) as { _tag: string })._tag).toBe("Success");
    const client = yield* clientOf(home);
    plan.input = { prompt: "Find it", cwd: root, title: "Find it", ...call };
    yield* sendInput(client, 1);
    yield* waitFor("the tool result", () =>
      provider.bodies.some((body) => !isChild(body) && carriesResult(body)),
    );
    const parentBodies = provider.bodies.filter((body) => !isChild(body));
    return {
      client,
      root,
      provider,
      parentTools: toolNamesIn(parentBodies[0]),
      result: json(parentBodies.find(carriesResult)),
      children: () => provider.bodies.filter(isChild),
      sessions: yield* ids(client),
    };
  });

describe("session_spawn when a plugin is off, on a release", () => {
  it.live(
    "pico/titles off: the child starts, the title is dropped and no error comes back",
    () =>
      Effect.gen(function* () {
        const seen = yield* unrestricted(off("titles"), {});
        expect(seen.result).toContain("Started session");
        expect(seen.result).toContain('"is_error":false');
        expect(seen.sessions).toHaveLength(2);
        const child = seen.sessions.find((id) => id !== PARENT) ?? "";
        expect(yield* titlesOf(seen.client, child)).toStrictEqual([]);
        yield* waitFor("the child's request", () => seen.children().length >= 1);
        expect(seen.children()).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "pico/completion off, which turns pico/titles off: the same",
    () =>
      Effect.gen(function* () {
        const seen = yield* unrestricted(off("completion"), {});
        expect(seen.result).toContain("Started session");
        expect(seen.sessions).toHaveLength(2);
        const child = seen.sessions.find((id) => id !== PARENT) ?? "";
        expect(yield* titlesOf(seen.client, child)).toStrictEqual([]);
        yield* waitFor("the child's request", () => seen.children().length >= 1);
        expect(seen.children()).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "pico/profiles off: a call without a profile starts the child, one with a profile is refused and creates nothing",
    () =>
      Effect.gen(function* () {
        const plain = yield* unrestricted(off("profiles"), {});
        expect(plain.result).toContain("Started session");
        expect(plain.sessions).toHaveLength(2);
        const given = yield* unrestricted(off("profiles"), { profile: "me/limited" });
        expect(given.result).toContain(
          "pico/profiles is off, so no profile can limit the child's tools and me/limited was not given to it. Spawn without profile, or tell the user.",
        );
        expect(given.sessions).toStrictEqual([PARENT]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "pico/session-tools off: the model has neither tool, pico/sessions/spawn still starts a child and its report reaches the parent",
    () =>
      Effect.gen(function* () {
        const seen = yield* unrestricted(off("session-tools"), {});
        expect(seen.parentTools).not.toContain("session_spawn");
        expect(seen.parentTools).not.toContain("session_send");
        const spawned = success(
          yield* seen.client.call("pico/sessions/spawn", {
            prompt: "Find it",
            cwd: seen.root,
            session: PARENT,
          }),
        ) as { _tag: string };
        expect(spawned._tag).toBe("Spawned");
        yield* waitFor("the child's report", () =>
          seen.provider.bodies.some((body) => lastText(body).includes("[from pico/jobs]")),
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.live(
    "pico/sessions off: pico/session-tools is off too",
    () =>
      Effect.gen(function* () {
        const seen = yield* unrestricted(off("sessions"), {});
        expect(seen.parentTools).not.toContain("session_spawn");
        expect(seen.parentTools).not.toContain("session_send");
        const outcome = yield* seen.client.call("pico/session-tools/spawn", {
          prompt: "x",
          cwd: seen.root,
          title: "x",
          session: PARENT,
        });
        expect(outcome._tag).not.toBe("Success");
      }).pipe(Effect.scoped),
    300_000,
  );
});

type Outcome = "no child" | "child that never runs" | "child that runs once";

const boundaries: ReadonlyArray<{
  readonly label: string;
  readonly at: Record<string, unknown>;
  readonly outcome: Outcome;
}> = [
  {
    label: "before pico/sessions/spawn",
    at: { action: "pico/sessions/spawn" },
    outcome: "no child",
  },
  {
    label: "before the model is checked",
    at: { action: "pico/models/check" },
    outcome: "no child",
  },
  { label: "before the hook's handlers", at: { hook: "init" }, outcome: "no child" },
  { label: "after the profile is inherited", at: { hook: "final" }, outcome: "no child" },
  {
    label: "before the child is created",
    at: { action: "pico/loop/create", session: "any" },
    outcome: "no child",
  },
  {
    label: "after the child is created and before its first write",
    at: { action: "pico/transcript/write", session: "child" },
    outcome: "child that never runs",
  },
  {
    label: "before the job starts",
    at: { action: "pico/jobs/start", session: "any" },
    outcome: "child that runs once",
  },
  {
    label: "before the first input",
    at: { action: "pico/loop/send", session: "child" },
    outcome: "child that runs once",
  },
  {
    label: "before the title",
    at: { action: "pico/titles/set", session: "any" },
    outcome: "child that runs once",
  },
  {
    label: "before the tool's result",
    at: { action: "pico/transcript/write", session: "parent" },
    outcome: "child that runs once",
  },
];

describe("a spawn from a restricted parent that pico stops with kill -9", () => {
  for (const { label, at, outcome } of boundaries) {
    it.live(
      `${label}: ${outcome}, with the parent's limits`,
      () =>
        Effect.gen(function* () {
          const { home, run } = yield* homeWith(built, "plain", shared());
          const plan: Plan = { tool: "session_spawn", input: {} };
          const { root, auth, provider, env } = yield* world(plan);
          yield* seedSettings(`${home}/data/@usepico/settings`, {
            "pico/pi-providers/authFile": auth,
          });
          yield* written(home, { profiling, killer: killer(home) });
          expect((yield* run(["start"], env)).code).toBe(0);
          expect(((yield* created(home, PARENT, root)) as { _tag: string })._tag).toBe("Success");
          const first = yield* clientOf(home);
          yield* first.call("pico/profiles/assign", { session: PARENT, profile: "me/limited" });
          yield* writeFile(`${home}/kill-at`, json({ ...at, parent: PARENT }));
          plan.input = { prompt: "Find it", cwd: root, title: "Find it" };
          yield* sendInput(first, 1).pipe(Effect.ignore);
          yield* waitFor("the kill", () => !Bun.file(`${home}/kill-at`).size);
          expect((yield* run(["start"], env)).code).toBe(0);
          const client = yield* clientOf(home);
          const reported = () =>
            provider.bodies.some(
              (body) => !isChild(body) && lastText(body).includes("[from pico/jobs]"),
            );
          if (outcome === "child that runs once") yield* waitFor("the child's report", reported);
          else yield* Effect.sleep("3 seconds");
          const children = (yield* ids(client)).filter((id) => id !== PARENT);
          const requests = provider.bodies.filter(isChild);
          expect(children).toHaveLength(outcome === "no child" ? 0 : 1);
          expect(requests.map(toolNamesIn)).toStrictEqual(
            outcome === "child that runs once" ? [["read", "session_spawn"]] : [],
          );
          for (const child of children)
            expect(success(yield* client.call("pico/profiles/of", { session: child }))).toBe(
              "me/limited",
            );
        }).pipe(Effect.scoped),
      300_000,
    );
  }
});
