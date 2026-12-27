import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { files } from "@usepico/files";
import { FilesApi, ReaderAnswer, ReaderInput } from "@usepico/files/api";
import { fold } from "@usepico/fold";
import { FoldApi } from "@usepico/fold/api";
import { ImagesApi } from "@usepico/images/api";
import { drawn, plain } from "@usepico/images/testing";
import { Action, Actions, Hooks, Plugin, PluginName } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, resultsIn, said, systemIn, toolNamesIn, toolSchemasIn } from "@usepico/pi/testing";
import { ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  appending,
  assign,
  exposing,
  kitPlugin,
  NotesApi,
  notesPlugin,
  S1,
  S2,
  ShellApi,
  shellPlugin,
  tempDir,
  toolResults,
  turn,
  withKernel,
} from "../test/profiles.ts";

const quiet = { profiles: { quiet: { off: [FoldApi.name] } } };

const render = (session: SessionId) =>
  Effect.flatMap(Actions.call(LoopApi.actions.render, { session }), (rendered) =>
    "messages" in rendered ? Effect.succeed(rendered) : Effect.die("render answered NoSession"),
  );

const reading = [called("call_1", "notes_read", {})];

const foldIn = ({ system, tools, messages }: Effect.Success<ReturnType<typeof render>>) => ({
  system: system.filter((part) => /^# (Ledger|Ended runs)/u.test(part)).length,
  tools: tools.map(({ name }) => name).filter((name) => name.startsWith("ledger_")),
  results: messages.filter(({ role }) => role === "result").length,
  notices: messages
    .flatMap((message) => (message.role === "user" ? message.parts : []))
    .filter((part) => part.type === "text" && part.text.startsWith("[from pico/fold]")).length,
});

const failureOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : "answered",
  );

const folded = {
  system: 2,
  tools: ["ledger_invalidate", "ledger_read", "ledger_search", "ledger_write"],
  results: 0,
  notices: 0,
};
const unfolded = { system: 0, tools: [], results: 1, notices: 0 };

const ExtraApi = Plugin.api("acme/shell-extra", {
  actions: { look: Action.define({ description: "Look around.", output: Schema.String }) },
});

const extraPlugin = Plugin.define(ExtraApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.as(
      exposing({
        group: "extra",
        description: "Look around and run commands.",
        tools: [
          { tool: "extra_look", action: ExtraApi.actions.look.name, mode: "eager" },
          { tool: "extra_shell", action: ShellApi.actions.run.name, mode: "eager" },
        ],
      }),
      { look: { run: () => Effect.succeed("nothing") } },
    ),
});

const WebApi = Plugin.api("acme/web", {
  actions: {
    read: Action.define({ description: "Read a page.", input: ReaderInput, output: ReaderAnswer }),
  },
});

// acme/web reads http URLs for pico/files, each as the text file page, and keeps the paths it reads.
const webPlugin = (page: string) => {
  const fetched: Array<string> = [];
  const definition = Plugin.define(WebApi, {
    requires: [FilesApi],
    setup: () =>
      Effect.as(
        Hooks.on(
          FilesApi.hooks.readers,
          (readers) =>
            Effect.succeed([...readers, { reads: "http URLs", read: WebApi.actions.read.name }]),
          { stage: "extend" },
        ),
        {
          read: {
            run: ({ path }) =>
              Effect.sync(() =>
                path.startsWith("http://") ? (fetched.push(path), { path: page }) : null,
              ),
          },
        },
      ),
  });
  return { definition, fetched };
};

describe("a plugin in off of a session's profile", () => {
  it.effect(
    "reads nothing for the session: read names nothing its reader reads and asks it for nothing, while a session with no profile gets the page and the image",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const url = "http://a.test/page";
        const image = `${dir}/pic.png`;
        yield* Effect.promise(() => Bun.write(`${dir}/page.md`, "the page\n"));
        const png = yield* drawn(plain(8, 6));
        yield* Effect.promise(() => Bun.write(image, png));
        const web = webPlugin(`${dir}/page.md`);
        const both = [
          called("call_1", "read", { path: url }),
          called("call_2", "read", { path: image }),
        ];
        const { result: fetchedOff, bodies } = yield* withKernel(
          yield* tempDir,
          [both, [said("不行")], both, [said("好")]],
          { profiles: { reader: { off: [WebApi.name, ImagesApi.name] } } },
          [files, web.definition],
          Effect.gen(function* () {
            yield* assign(S1, "reader");
            yield* turn(S1, 1);
            const fetched = [...web.fetched];
            yield* turn(S2, 1);
            return fetched;
          }),
        );
        const readIn = (body: unknown) =>
          toolSchemasIn(body).find(({ name }) => name === "read")?.description;
        expect([readIn(bodies[0]), readIn(bodies[2])]).toStrictEqual([
          FilesApi.actions.read.description,
          `${FilesApi.actions.read.description} Also reads: http URLs; PNG, JPEG, GIF and WebP images, shown as images.`,
        ]);
        expect(fetchedOff).toStrictEqual([]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            text: expect.stringContaining(`${url} does not exist.`),
          },
          {
            call: "call_2",
            failed: true,
            text: expect.stringContaining(`${image} cannot be read as text: it is a PNG image.`),
          },
        ]);
        expect(web.fetched).toStrictEqual([url]);
        expect(resultsIn(bodies[3])).toStrictEqual([
          { call: "call_1", failed: false, text: `[${url}]\n1:the page` },
          { call: "call_2", failed: false, text: "PNG image, 8x6" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "changes nothing in the session's request, which renders as it does in a pico without the plugin, while it adds its text and tools and prunes the ended run of a session with no profile",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* tempDir,
          [reading, [said("空的")], reading, [said("空的")]],
          quiet,
          [notesPlugin, fold],
          Effect.gen(function* () {
            yield* assign(S1, "quiet");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
            return { s1: yield* render(S1), s2: yield* render(S2) };
          }),
        );
        const { result: bare } = yield* withKernel(
          yield* tempDir,
          [reading, [said("空的")]],
          {},
          [notesPlugin],
          Effect.andThen(turn(S1, 1), render(S1)),
        );
        expect(result.s1).toStrictEqual(bare);
        expect(foldIn(result.s1)).toStrictEqual(unfolded);
        expect(foldIn(result.s2)).toStrictEqual(folded);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "offers the session no tool: a call of one fails and runs nothing, and pico/tools/run and search do not find it, while a session with no profile runs it",
    () =>
      Effect.gen(function* () {
        const shell = shellPlugin();
        const { result, bodies } = yield* withKernel(
          yield* tempDir,
          [
            [called("call_1", "shell_run", {})],
            [said("不行")],
            [called("call_1", "shell_run", {})],
            [said("好")],
          ],
          { profiles: { reader: { off: [ShellApi.name] } } },
          [notesPlugin, shell.definition],
          Effect.gen(function* () {
            yield* assign(S1, "reader");
            const entries = yield* turn(S1, 1);
            const run = yield* failureOf(
              Actions.call(ToolsApi.actions.run, {
                session: S1,
                cwd: "/tmp/w",
                name: "shell_run",
                input: {},
              }),
            );
            const search = (session: SessionId) =>
              Effect.map(
                Actions.call(ToolsApi.actions.search, { session, cwd: "/tmp/w", query: "shell" }),
                (tools) => tools.map(({ name }) => name),
              );
            const ranOff = shell.ran();
            yield* turn(S2, 1);
            return {
              entries,
              run,
              s1: yield* search(S1),
              s2: yield* search(S2),
              ranOff,
            };
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read", "notes_write"]);
        expect(toolResults(result.entries)).toStrictEqual([
          { call: "call_1", failed: true, text: expect.stringContaining("shell_run") },
        ]);
        expect(result.run).toContain("shell_run");
        expect({ s1: result.s1, s2: result.s2.toSorted() }).toStrictEqual({
          s1: [],
          s2: ["shell_history", "shell_run"],
        });
        expect(result.ranOff).toBe(0);
        expect(shell.ran()).toBe(1);
        expect(resultsIn(bodies[3])).toStrictEqual([
          { call: "call_1", failed: false, text: "ran" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is off from the next model request when the profile is assigned after a run, and its actions still answer",
    () =>
      Effect.gen(function* () {
        const { result, bodies } = yield* withKernel(
          yield* tempDir,
          [reading, [said("空的")], [said("好")]],
          quiet,
          [notesPlugin, fold],
          Effect.gen(function* () {
            yield* turn(S1, 1);
            yield* Actions.call(FoldApi.actions.write, {
              session: S1,
              key: "status/printer",
              summary: "out of paper",
            });
            const before = foldIn(yield* render(S1));
            yield* assign(S1, "quiet");
            yield* turn(S1, 2);
            const { total } = yield* Actions.call(FoldApi.actions.search, {
              session: S1,
              query: "paper",
            });
            return { before, after: foldIn(yield* render(S1)), total };
          }),
        );
        expect(result).toStrictEqual({
          before: { ...folded, notices: 1 },
          after: unfolded,
          total: 1,
        });
        expect(toolNamesIn(bodies[1])).toStrictEqual(expect.arrayContaining(folded.tools));
        expect(toolNamesIn(bodies[2])).toStrictEqual(["notes_read", "notes_write"]);
        expect(systemIn(bodies[2])).toStrictEqual([]);
        expect(resultsIn(bodies[2])).toStrictEqual([
          { call: "call_1", failed: false, text: "no notes" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has no action the session's model may call through a tool another plugin registers, which keeps its own tools though its name starts with the name of the plugin that is off",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* tempDir,
          [[said("好")], [said("好")]],
          { profiles: { reader: { off: [ShellApi.name] } } },
          [shellPlugin().definition, extraPlugin],
          Effect.gen(function* () {
            yield* assign(S1, "reader");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["extra_look"]);
        expect(toolNamesIn(bodies[1])).toStrictEqual(
          expect.arrayContaining(["extra_look", "extra_shell"]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("deletes what it keeps for the session when the session is deleted", () =>
    Effect.gen(function* () {
      const { result } = yield* withKernel(
        yield* tempDir,
        [[said("好")], [said("好")]],
        quiet,
        [fold],
        Effect.gen(function* () {
          yield* turn(S1, 1);
          yield* turn(S2, 1);
          const written = yield* Actions.call(FoldApi.actions.write, {
            session: S1,
            key: "status/printer",
            summary: "out of paper",
          });
          yield* assign(S1, "quiet");
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          return yield* failureOf(Actions.call(FoldApi.actions.read, { session: S2, ...written }));
        }),
      );
      expect(result).toBe("no ledger version 1");
    }).pipe(Effect.scoped),
  );
});

describe("a profile a define handler returns", () => {
  it.effect(
    "turns off the plugins it names, and is not defined when it names pico/profiles, so a session assigned it sees no tools",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const shell = shellPlugin().definition;
        const kit = (...off: ReadonlyArray<PluginName>) =>
          kitPlugin(appending({ name: "acme/reader", off }));
        const good = yield* withKernel(
          dir,
          [[said("好")]],
          {},
          [kit(ShellApi.name), notesPlugin, shell],
          Effect.andThen(assign(S1, "acme/reader"), turn(S1, 1)),
        );
        expect(toolNamesIn(good.bodies[0])).toStrictEqual(["notes_read", "notes_write"]);
        const bad = yield* withKernel(
          dir,
          [[said("好")]],
          {},
          [kit(NotesApi.name, PluginName.make("pico/profiles")), notesPlugin, shell],
          turn(S1, 2),
        );
        expect(toolNamesIn(bad.bodies[0])).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
