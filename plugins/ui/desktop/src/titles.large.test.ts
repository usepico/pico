import { seedSettings } from "@usepico/settings/testing";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { authFile, called, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { launch, promise, settled } from "../test/layout-window.ts";
import { rowsOf, showSidebarTree, treeShown } from "../test/new-session.ts";
import { boxOf, rowsOf as boxRowsOf } from "../test/palette-home.ts";
import { FirstParty, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T4S${n}`;
const input = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WV00${n}`;

// Anthropic's endpoint as a fake: the conversation says "Let me check the log" and calls bash, then
// ends with "The connection pool is full"; the fake answers a title request with the title.
const scripted = (body: unknown) => {
  const sent = JSON.stringify(body);
  return sent.includes("tool_result")
    ? [said("The connection pool is full")]
    : [said("Let me check the log"), called("toolu_1", "bash", { command: "true" })];
};

// The conversation's first request waits until open is called, so that the first line shows before its
// answer.
const heldFirst = (fake: ReturnType<typeof fakeAnthropic>, held: boolean) => {
  const gate = Promise.withResolvers<void>();
  if (!held) gate.resolve();
  let first = true;
  return {
    fake: {
      ...fake,
      fetch: async (...args: Parameters<typeof fake.fetch>) => {
        if (first) {
          first = false;
          await gate.promise;
        }
        return fake.fetch(...args);
      },
    },
    open: () => gate.resolve(),
  };
};

const tabTexts = ({ page }: Window) => promise(() => page.locator(".dv-tab").allTextContents());

const homeOf = (held = false) =>
  Effect.gen(function* () {
    const release = yield* FirstParty;
    const dir = yield* tempDir;
    const home = `${dir}/home`;
    const fake = fakeAnthropic(scripted, { titles: () => [said("**Login timeouts**")] });
    const gate = heldFirst(fake, held);
    const base = yield* serve(gate.fake);
    const auth = yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789");
    yield* (yield* FileSystem.FileSystem).makeDirectory(`${home}/user`, { recursive: true });
    yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi-providers/authFile": auth });
    const env = { ANTHROPIC_BASE_URL: base, HOME: dir };
    const daemon = yield* startDaemon({ home, release, env });
    const script = yield* scriptOn(home);
    const project = `${dir}/demo`;
    yield* makeDirectory(project);
    return { home, release, env, daemon, script, project, fake, open: gate.open };
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const titleEntries = (
  script: (action: string, input: never) => Effect.Effect<unknown>,
  session: string,
) =>
  Effect.map(
    script("pico/transcript/read", {
      session,
      where: { _tag: "In", field: "kind", values: ["title"] },
    } as never),
    (read) =>
      (read as { entries: ReadonlyArray<{ key: string; data: { title: string } }> }).entries,
  );

layer(FirstParty.layer, { excludeTestServices: true, timeout: "5 minutes" })(
  "a session a client started, on a release",
  (it) => {
    it.effect(
      "gets one title request with its first input and its last text, and keeps the title across a restart",
      () =>
        Effect.gen(function* () {
          const { home, release, env, daemon, script, project, fake } = yield* homeOf();
          yield* script("pico/loop/create", { id: id(1), cwd: project, model } as never);
          yield* script("pico/loop/send", {
            session: id(1),
            id: input(1),
            text: "Why does login time out?",
          } as never);
          let entries = yield* titleEntries(script, id(1));
          for (let n = 0; n < 100 && entries.length === 0; n += 1) {
            yield* Effect.sleep("100 millis");
            entries = yield* titleEntries(script, id(1));
          }
          expect(entries).toMatchObject([{ key: "title", data: { title: "Login timeouts" } }]);
          const asked = fake.titleRequests.map(({ body }) => JSON.stringify(body));
          expect(asked).toHaveLength(1);
          expect(asked[0]).toContain("Why does login time out?");
          expect(asked[0]).toContain("The connection pool is full");
          expect(asked[0]).not.toContain("Let me check the log");
          yield* daemon.stop;
          const again = yield* startDaemon({ home, release, env });
          const after = yield* scriptOn(home);
          expect(yield* titleEntries(after, id(1))).toHaveLength(1);
          yield* again.stop;
        }),
      120_000,
    );
  },
);

const picked =
  "Why does [@login](mention:pico/skills/skill?id=%2Fsrv%2Flogin%2FSKILL.md) time out?";

// The window's plugins load a moment after the bar, and a key pressed before is left to the page.
const boxHas = (window: Window, title: string) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 60; tries++) {
      yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
      const opened = yield* promise(() =>
        boxOf(window)
          .waitFor({ timeout: 500 })
          .then(
            () => true,
            () => false,
          ),
      );
      if (opened) {
        yield* promise(() => window.page.keyboard.type("login"));
        yield* settled(boxRowsOf(window), (groups) =>
          groups.some(({ rows }) => rows.some(({ text }) => text.includes(title))),
        );
        return yield* promise(() => window.page.keyboard.press("Escape"));
      }
    }
    return yield* Effect.die("the search box did not open");
  });

// The row's text ends with its mark while the run goes on.
const titleOf = (row: string | null | undefined) => row?.replace(/ Running$/u, "");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the tree and the tab of a session a client started", (it) => {
  it.effect(
    "show the first line until the answer, then the model's title, which stays when pico is gone",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, project, open } = yield* homeOf(true);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        } as never)) as { readonly id: string };
        yield* script("pico/loop/create", { id: id(1), cwd: project, model } as never);
        yield* script("pico/workspaces/open", { workspace, session: id(1) } as never);
        yield* script("pico/loop/send", {
          session: id(1),
          id: input(1),
          text: picked,
        } as never);
        const userData = yield* tempDir;
        const window = yield* launch(home, userData);
        yield* showSidebarTree(window);
        yield* treeShown(window);
        yield* settled(
          rowsOf(window),
          ([demo]) => titleOf(demo?.[1]) === "Why does @login time out?",
        );
        yield* promise(() =>
          window.page
            .getByRole("navigation", { name: "Sessions" })
            .locator("li > div > button:first-child")
            .first()
            .click(),
        );
        yield* settled(tabTexts(window), (tabs) =>
          tabs.some((tab) => tab.includes("Why does @login time out?")),
        );
        yield* boxHas(window, "Why does @login time out?");
        const shots = process.env["TITLES_SHOTS"];
        if (shots !== undefined)
          yield* promise(() => window.page.screenshot({ path: `${shots}/before.png` }));
        const inputs = (yield* script("pico/transcript/read", {
          session: id(1),
          where: { _tag: "In", field: "kind", values: ["input"] },
        } as never)) as { readonly entries: ReadonlyArray<{ data: { text: string } }> };
        expect(inputs.entries.map(({ data }) => data.text)).toStrictEqual([picked]);
        open();
        yield* settled(rowsOf(window), ([demo]) => titleOf(demo?.[1]) === "Login timeouts");
        yield* settled(tabTexts(window), (tabs) =>
          tabs.some((tab) => tab.includes("Login timeouts")),
        );
        if (shots !== undefined)
          yield* promise(() => window.page.screenshot({ path: `${shots}/after.png` }));
        // The window saves the session list one second after it came.
        yield* Effect.sleep("1500 millis");
        yield* quit(window);
        yield* daemon.stop;
        const offline = yield* launch(home, userData);
        yield* settled(tabTexts(offline), (tabs) =>
          tabs.some((tab) => tab.includes("Login timeouts")),
        );
        if (shots !== undefined)
          yield* promise(() => offline.page.screenshot({ path: `${shots}/offline.png` }));
        yield* settled(rowsOf(offline), ([demo]) => titleOf(demo?.[1]) === "Login timeouts");
        yield* quit(offline);
      }),
    120_000,
  );
});
