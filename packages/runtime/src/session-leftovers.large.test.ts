import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import { authFile, called, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import { type Client } from "@usepico/server/client";
import { seedSettings } from "@usepico/settings/testing";
import {
  type Allowed,
  type Hit,
  type Needle,
  describeHit,
  nameOf,
  scanHome,
  unexplained,
  unreached,
  unseen,
} from "../test/home-scan.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import { clientOf, created, spawned, tempDir, writeFile } from "../test/runtime-process.ts";
import { manifest, written } from "../test/user-plugins.ts";

const checkout = `${import.meta.dirname}/../../..`;
const shared = sharedRelease();

const parts = [
  "prompt",
  "output",
  "file",
  "key",
  "summary",
  "body",
  "repl",
  "reply",
  "title",
  "web",
  "page",
] as const;

const wordsOf = (who: string) =>
  Object.fromEntries(parts.map((part) => [part, `xq${who}${part}`])) as Record<
    (typeof parts)[number],
    string
  >;

const sessions = {
  parent: { id: "01KDVDNA006WS0A7AS7VS1T4TR", words: wordsOf("parent") },
  other: { id: "01KDVDNB7Q0E5T3M4RWY2ZPXH9", words: wordsOf("other") },
};
const childWords = { prompt: "xqchildprompt", reply: "xqchildreply", title: "xqchildtitle" };

const needlesOf = (who: string, id: string, words: Readonly<Record<string, string>>) => [
  { label: `the id of ${who}`, text: id },
  ...Object.entries(words).map(([part, text]) => ({ label: `the ${part} word of ${who}`, text })),
];

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const Body = Schema.Struct({
  messages: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        role: Schema.optionalKey(Schema.String),
        content: Schema.optionalKey(Schema.Unknown),
      }),
    ),
  ),
});
type Body = typeof Body.Type;
const bodyOf = Schema.decodeUnknownSync(Body);

const whoAsked = (body: Body) => {
  const text = JSON.stringify(body.messages?.[0] ?? "");
  return (
    Object.entries(sessions).find(([, { words }]) => text.includes(words.prompt))?.[0] ??
    (text.includes(childWords.prompt) ? "child" : undefined)
  );
};

const script = (root: string, word: string) => {
  const words = wordsOf(word);
  return (turn: number) =>
    turn === 0
      ? [
          called("c1", "bash", { command: `echo ${words.output}` }),
          called("c2", "write", { path: `${root}/${word}.txt`, content: words.file }),
          called("c3", "ledger_write", {
            key: words.key,
            summary: words.summary,
            body: words.body,
          }),
          called("c4", "repl", { code: `console.log("${words.repl}")` }),
          called("c5", "read", { path: `${root}/${word}.txt` }),
        ]
      : [said(`${words.reply} ![pic](${root}/pic.png) ![page](${root}/${words.page}.html)`)];
};

const isSuccess = Schema.is(Schema.TaggedStruct("Success", { output: Schema.Unknown }));

const call = (client: Client, action: string, input: Schema.Json) =>
  Effect.flatMap(client.call(action, input), (outcome) =>
    isSuccess(outcome)
      ? Effect.succeed(outcome.output)
      : Effect.die(`${action} did not succeed: ${JSON.stringify(outcome)}`),
  );

const firstOf = (client: Client, action: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const items = yield* client.subscribe(action, {});
      const head = yield* Stream.runHead(items);
      if (head._tag === "None") return yield* Effect.die(`${action} sent no item`);
      return head.value;
    }),
  );

const orTimeOut = (what: string) =>
  Effect.timeoutOrElse({
    duration: "60 seconds",
    orElse: () => Effect.die(`no ${what} within 60 seconds`),
  });

const untilItem = (client: Client, action: string, what: string, found: (item: never) => boolean) =>
  Effect.scoped(
    Effect.gen(function* () {
      const items = yield* client.subscribe(action, {});
      yield* Stream.runHead(Stream.filter(items, (item) => found(item as never)));
    }),
  ).pipe(orTimeOut(what));

type Row = { session: string; running: boolean; end: unknown };

const untilSettled = (client: Client, ids: ReadonlyArray<string>) =>
  untilItem(
    client,
    "pico/loop/states",
    "settled run of every session",
    (list: ReadonlyArray<Row>) =>
      ids.every((id) => list.some((row) => row.session === id && !row.running && row.end !== null)),
  );

const untilJob = (client: Client, session: string, id: string, state: string) =>
  Effect.gen(function* () {
    while (true) {
      const { jobs } = (yield* call(client, "pico/jobs/list", { session })) as {
        jobs: ReadonlyArray<{ id: string; state: string }>;
      };
      if (jobs.some((job) => job.id === id && job.state === state)) return;
      yield* Effect.sleep("100 millis");
    }
  }).pipe(orTimeOut(`${state} job ${id}`));

const untilTitled = (client: Client, id: string, title: string) =>
  untilItem(
    client,
    "pico/titles/list",
    `title ${title} of ${id}`,
    (list: ReadonlyArray<{ session: string; title: string | null }>) =>
      list.some((row) => row.session === id && row.title === title),
  );

const keptBy = (client: Client, session: string) =>
  Effect.gen(function* () {
    const titles = (yield* firstOf(client, "pico/titles/list")) as ReadonlyArray<{
      session: string;
    }>;
    return {
      entries: yield* call(client, "pico/transcript/read", { session }),
      pinned: ((yield* firstOf(client, "pico/pins/list")) as ReadonlyArray<string>).includes(
        session,
      ),
      title: titles.find((row) => row.session === session),
      jobs: ((yield* call(client, "pico/jobs/list", { session })) as { jobs: unknown }).jobs,
      workspace: yield* call(client, "pico/workspaces/of", { session }),
    };
  });

const profile = "me/leftovers/open";
const automation = "me/leftovers/wait";

const leftoversPlugin = {
  "package.json": manifest("@me/leftovers"),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";

const Wait = Workflow.make("${automation}", {
  payload: { n: Schema.Int },
  idempotencyKey: ({ n }) => \`\${n}\`,
});

export default Plugin.define(Plugin.api("me/leftovers", {}), {
  requires: [AutomationApi, ProfilesApi],
  setup: () =>
    Effect.andThen(
      Hooks.on(ProfilesApi.hooks.define, (all) => Effect.succeed([...all, { name: "${profile}" }]), {
        stage: "extend",
      }),
      Automation.define(
        Wait,
        () => Activity.make({ name: "wait", execute: Effect.sleep("10 minutes") }),
        { description: "Waits for ten minutes." },
      ),
    ),
});
`,
};

const allowed: ReadonlyArray<Allowed> = [
  {
    database: /^data\/@usepico\/transcript\/transcript\.db$/u,
    table: "deleted_sessions",
    column: "id",
    reason:
      "pico/transcript keeps the id of a deleted session so it never becomes a session again (#407)",
  },
  {
    path: /^data\/@usepico\/workspaces\/[0-9A-Z]+\/[0-9A-Z]+$/u,
    reason:
      "pico/workspaces creates the session's folder when it opens the session and never removes it (#741)",
  },
  ...["sessions", "inputs", "runs", "requests", "tools", "deletions", "witnessed"].flatMap(
    (table) =>
      (table === "sessions" ? ["id", "parent"] : ["session"]).map((column): Allowed => ({
        database: /^data\/@usepico\/stats\/stats\.db$/u,
        table,
        column,
        reason: "pico/stats keeps records of five kinds past a delete (#462)",
      })),
  ),
];

describe("a deleted session", () => {
  it.live(
    "leaves nothing in the home that names it or its child, also after a restart, and changes nothing of another session",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* written(home, { leftovers: leftoversPlugin });
        yield* Effect.promise(() => Bun.write(`${root}/pic.png`, png));
        for (const { words } of Object.values(sessions))
          yield* Effect.promise(() =>
            Bun.write(`${root}/${words.page}.html`, `<p>${words.page}</p>`),
          );
        const web = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: (request) => {
                const word = new URL(request.url).pathname.slice(1);
                return new Response(
                  `<html><body><article><h1>${word}</h1><p>${word} is on a page long enough for the reader to keep it as the main content of the page.</p></article></body></html>`,
                  { headers: { "content-type": "text/html" } },
                );
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const provider = fakeAnthropic(
          (sent) => {
            const body = bodyOf(sent);
            const who = whoAsked(body);
            const turn = (body.messages ?? []).filter(({ role }) => role === "assistant").length;
            if (who === "child") return [said(childWords.reply)];
            if (who === "parent" || who === "other") return script(root, who)(turn);
            return [said("ok")];
          },
          {
            titles: (sent) => {
              const who = whoAsked(bodyOf(sent));
              return [said(who === "parent" || who === "other" ? sessions[who].words.title : "")];
            },
          },
        );
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };

        let logs = "";
        const running = <A, E>(body: (client: Client) => Effect.Effect<A, E, Scope.Scope>) =>
          Effect.scoped(
            Effect.gen(function* () {
              const daemon = yield* spawned({
                runtime: runtimeOf(shared()),
                args: ["--home", home, "daemon"],
                root,
                env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${home}/cache/transpiled`, ...env },
              });
              yield* daemon.ready;
              const result = yield* body(yield* clientOf(home));
              yield* daemon.signal("SIGKILL");
              yield* daemon.exited;
              logs += daemon.stdout() + daemon.stderr();
              yield* writeFile(`${home}/logs/launcher.log`, logs);
              return result;
            }),
          );

        const started = yield* running((client) =>
          Effect.gen(function* () {
            yield* Effect.forEach(Object.values(sessions), ({ id }) => created(home, id, root));
            const workspace = (yield* call(client, "pico/workspaces/create", {
              name: "notes",
              projects: [root],
            })) as { id: string };
            for (const { id, words } of Object.values(sessions)) {
              yield* call(client, "pico/loop/send", {
                session: id,
                id: `01KDVDNAZ9GMVY4WD7SY5WWX${id.slice(-2)}`,
                text: `${words.prompt} go`,
              });
              yield* call(client, "pico/pins/pin", { session: id, pinned: true });
              yield* call(client, "pico/images/add", { session: id, data: png.toString("base64") });
              yield* call(client, "pico/unread/read", { session: id, through: 2 });
              yield* call(client, "pico/fetch/read", {
                path: `http://127.0.0.1:${web.port}/${words.web}`,
                raw: false,
                session: id,
              });
              yield* call(client, "pico/workspaces/open", { workspace: workspace.id, session: id });
            }
            const child = (yield* call(client, "pico/sessions/spawn", {
              prompt: childWords.prompt,
              cwd: root,
              session: sessions.parent.id,
              title: childWords.title,
            })) as { session: string };
            yield* untilSettled(client, [sessions.parent.id, sessions.other.id, child.session]);
            yield* untilTitled(client, sessions.parent.id, sessions.parent.words.title);
            yield* untilTitled(client, sessions.other.id, sessions.other.words.title);
            yield* call(client, "pico/history/search", { query: "xq" });
            yield* call(client, "pico/stats/report", {});
            for (const id of [sessions.parent.id, sessions.other.id, child.session])
              yield* call(client, "pico/profiles/assign", { session: id, profile });
            const startFor = (session: string, n: number) =>
              call(client, "pico/automation-tools/start", {
                automation,
                payload: { n },
                session,
              }).pipe(Effect.map((started) => (started as { execution: string }).execution));
            const other = yield* startFor(sessions.other.id, 2);
            yield* call(client, "pico/loop/archive", {
              session: sessions.parent.id,
              archived: true,
            });
            const parent = yield* startFor(sessions.parent.id, 1);
            return { child: child.session, executions: { parent, other } };
          }),
        );
        const { child, executions } = started;

        const parentNeedles: ReadonlyArray<Needle> = [
          ...needlesOf("the deleted session", sessions.parent.id, sessions.parent.words),
          ...needlesOf("its child", child, childWords),
        ];
        const otherNeedles = needlesOf(
          "the other session",
          sessions.other.id,
          sessions.other.words,
        );

        const listing = Bun.spawnSync(
          [process.execPath, `${checkout}/scripts/check-session-data.ts`, "--storing"],
          { cwd: checkout },
        );
        expect(listing.exitCode, listing.stderr.toString()).toBe(0);
        const dirs = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(
          listing.stdout.toString(),
        );
        const storing = new Map(
          yield* Effect.forEach(dirs, (dir) =>
            Effect.promise(() => Bun.file(`${checkout}/plugins/${dir}/package.json`).text()).pipe(
              Effect.flatMap(
                Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({ name: Schema.String }))),
              ),
              Effect.map(({ name }) => [dir, name] as const),
            ),
          ),
        );
        expect(storing.size).toBeGreaterThan(0);
        const seeded = scanHome(home, parentNeedles);
        expect([
          ...unreached(storing, seeded).map(
            ([dir, pkg]) =>
              `plugins/${dir} stores data for a session, but nothing in data/${pkg}/ names the deleted session or its child; seed it`,
          ),
          ...unseen(parentNeedles, seeded).map(
            ({ label }) =>
              `nothing in the home holds ${label} before the delete, so it proves nothing after`,
          ),
        ]).toEqual([]);
        const otherBefore = scanHome(home, otherNeedles);

        const kept = yield* running((client) =>
          Effect.gen(function* () {
            const before = yield* keptBy(client, sessions.other.id);
            yield* untilJob(client, sessions.parent.id, executions.parent, "cancelled");
            const again = (yield* call(client, "pico/automation-tools/start", {
              automation,
              payload: { n: 3 },
              session: sessions.parent.id,
            })) as { execution: string };
            yield* untilJob(client, sessions.parent.id, again.execution, "running");
            expect(
              yield* call(client, "pico/loop/delete", { session: sessions.parent.id }),
            ).toEqual({
              _tag: "Deleted",
            });
            yield* call(client, "pico/history/search", { query: "xq" });
            expect(
              (
                (yield* call(client, "pico/transcript/list", {})) as ReadonlyArray<{ id: string }>
              ).map(({ id }) => id),
            ).toEqual([sessions.other.id]);
            return { before, after: yield* keptBy(client, sessions.other.id) };
          }),
        );
        expect(kept.after).toEqual(kept.before);

        const afterDelete = scanHome(home, [...parentNeedles, ...otherNeedles]);
        yield* running((client) =>
          Effect.gen(function* () {
            yield* call(client, "pico/history/search", { query: "xq" });
            yield* untilSettled(client, [sessions.other.id]);
            yield* untilJob(client, sessions.other.id, executions.other, "running");
          }),
        );
        const afterRestart = scanHome(home, [...parentNeedles, ...otherNeedles]);

        const problems = (when: string, hits: ReadonlyArray<Hit>) => {
          const ofParent = hits.filter(({ needle }) =>
            parentNeedles.some(({ label }) => label === needle),
          );
          const { leftovers, unused } = unexplained(ofParent, allowed);
          return [
            ...leftovers.map((hit) => `${when}: ${describeHit(hit, parentNeedles)}`),
            ...unused.map(
              (entry) => `${when}: allowed ${nameOf(entry)} matches nothing any more; remove it`,
            ),
          ];
        };
        const otherOf = (hits: ReadonlyArray<Hit>) =>
          hits.filter(({ needle }) => otherNeedles.some(({ label }) => label === needle));
        expect([
          ...problems("after the delete", afterDelete),
          ...problems("after a restart", afterRestart),
        ]).toEqual([]);
        expect(otherOf(afterDelete)).toEqual(otherBefore);
        expect(otherOf(afterRestart)).toEqual(otherBefore);
      }),
    180_000,
  );
});
