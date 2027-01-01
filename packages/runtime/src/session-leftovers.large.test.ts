import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import {
  asksTitle,
  authFile,
  called,
  fakeAnthropic,
  said,
  serve,
} from "@usepico/pi-providers/testing";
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
} from "../test/home-scan.ts";
import { clientOf, created, spawned, tempDir } from "../test/runtime-process.ts";

const checkout = `${import.meta.dirname}/../../..`;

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

// Words that stand in the messages, command output, files, ledger entries, title and pages of one
// session only, so a hit on one names that session.
const wordsOf = (who: string) =>
  Object.fromEntries(parts.map((part) => [part, `xq${who}${part}`])) as Record<
    (typeof parts)[number],
    string
  >;

const sessions = {
  parent: { id: "01KDVDNA006WS0A7AS7VS1T4TR", words: wordsOf("parent") },
  other: { id: "01KDVDNB7Q0E5T3M4RWY2ZPXH9", words: wordsOf("other") },
};
const childWords = { prompt: "xqchildprompt", reply: "xqchildreply" };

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

// One reply that calls a tool of each plugin that writes to disk, then a reply with an image and a
// page, which pico/images and pico/html copy.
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

const untilItem = (client: Client, action: string, found: (item: never) => boolean) =>
  Effect.scoped(
    Effect.gen(function* () {
      const items = yield* client.subscribe(action, {});
      yield* Stream.runHead(Stream.filter(items, (item) => found(item as never)));
    }),
  ).pipe(Effect.timeout("60 seconds"));

type Row = { session: string; running: boolean; end: unknown };

const untilSettled = (client: Client, ids: ReadonlyArray<string>) =>
  untilItem(client, "pico/loop/states", (list: ReadonlyArray<Row>) =>
    ids.every((id) => list.some((row) => row.session === id && !row.running && row.end !== null)),
  );

const untilTitled = (client: Client, id: string) =>
  untilItem(
    client,
    "pico/titles/list",
    (list: ReadonlyArray<{ session: string; title: string | null }>) =>
      list.some((row) => row.session === id && row.title?.startsWith("xq") === true),
  );

// What pico's plugins keep for a session, as clients read it.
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
      jobs: yield* call(client, "pico/jobs/list", { session }),
      workspace: yield* call(client, "pico/workspaces/of", { session }),
    };
  });

const excused: Readonly<Record<string, string>> = {
  "automation-tools":
    "its row lives only from the start of an execution a session started until the execution ends, and the only automations pico has of its own, pico/retention's, end within milliseconds",
  profiles:
    "no plugin of pico's own defines a profile, so assign answers ProfileNotFound and stores nothing; only a user plugin defines one, and a user plugin loads after a type check that a daemon run from a checkout fails",
};

const allowed: ReadonlyArray<Allowed> = [
  {
    database: /\/transcript\.db$/u,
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
        database: /\/stats\.db$/u,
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
        const provider = fakeAnthropic((sent) => {
          const body = bodyOf(sent);
          const who = whoAsked(body);
          const turn = (body.messages ?? []).filter(({ role }) => role === "assistant").length;
          if (asksTitle(body))
            return [
              said(
                who === "parent" || who === "other" ? sessions[who].words.title : "xqchildtitle",
              ),
            ];
          if (who === "child") return [said(childWords.reply)];
          if (who === "parent" || who === "other") return script(root, who)(turn);
          return [said("ok")];
        });
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };

        const running = <A, E>(body: (client: Client) => Effect.Effect<A, E, Scope.Scope>) =>
          Effect.scoped(
            Effect.gen(function* () {
              const daemon = yield* spawned({ args: ["--home", home, "daemon"], root, env });
              yield* daemon.ready;
              return yield* body(yield* clientOf(home));
            }),
          );

        const child = yield* running((client) =>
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
            const spawned = (yield* call(client, "pico/sessions/spawn", {
              prompt: childWords.prompt,
              cwd: root,
              session: sessions.parent.id,
            })) as { session: string };
            const everyone = [sessions.parent.id, sessions.other.id, spawned.session];
            yield* untilSettled(client, everyone);
            yield* untilTitled(client, sessions.parent.id);
            yield* untilTitled(client, sessions.other.id);
            yield* call(client, "pico/history/search", { query: "xq" });
            yield* call(client, "pico/stats/report", {});
            return spawned.session;
          }),
        );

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
        const seeded = scanHome(home, [...parentNeedles, ...otherNeedles]);
        const { missing, stale } = unreached(storing, seeded, excused);
        expect([
          ...missing.map(
            ([dir, pkg]) =>
              `plugins/${dir} stores data for a session, but nothing in data/${pkg}/ names the sessions the test gave data; seed it, or excuse it with the reason it cannot be seeded`,
          ),
          ...stale.map(
            (dir) =>
              `plugins/${dir} is excused, but the test finds its data or it stores none any more; remove the excuse`,
          ),
        ]).toEqual([]);
        const otherBefore = scanHome(home, otherNeedles);

        const kept = yield* running((client) =>
          Effect.gen(function* () {
            const before = yield* keptBy(client, sessions.other.id);
            yield* call(client, "pico/loop/archive", {
              session: sessions.parent.id,
              archived: true,
            });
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
        yield* running(() => Effect.void);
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
