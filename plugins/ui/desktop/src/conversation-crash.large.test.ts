import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  click,
  openFromMenu,
  openFromTree,
  panels,
  promise,
  sessionRow,
  settled,
  statusOf,
  tabIn,
  texts,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a conversation whose views crash in the desktop window", (it) => {
  it.effect(
    "shows a row whose view throws and a row no plugin draws as one line of text each, and the replies as plain text while the replacement of Markdown does not start, with every other row drawn, also in a second tab of the conversation",
    () =>
      Effect.gen(function* () {
        const { dir, home, release, env } = yield* picoHomeWith(
          enabled("@acme/crashing-row-ui") + enabled("@acme/crashing-md-ui"),
        );
        yield* startDaemon({ home, release, env });
        const script = yield* scriptOn(home);
        const session = "01KDVDNA006WS0A7AS7VS1T4S1";
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: session,
          cwd: project,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace, session });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        const openSession = Effect.gen(function* () {
          yield* openFromMenu(window, 0, "Sessions");
          yield* promise(() => sessionRow(window, session).click());
        });
        yield* openSession;
        const conversations = window.page.locator('[aria-label="Conversation"]');
        const rows = conversations.first().locator(":scope > div > ol > li");
        const send = (id: string, text: string) =>
          Effect.andThen(
            script("pico/loop/send", { session, id: `01KDVDNAZ9GMVY4WD7SY5WZ${id}`, text }),
            promise(() => rows.getByText(replyTo(text)).waitFor({ timeout: 5_000 })),
          );
        yield* send("001", "**hi** there");
        yield* script("pico/transcript/write", {
          session,
          entries: [{ kind: "acme-crash", data: { text: "a" } }],
        });
        yield* send("002", "still here");
        yield* script("pico/transcript/write", {
          session,
          entries: [{ kind: "acme-odd", data: { n: 1 } }],
        });
        yield* send("003", "and here");

        const shown = (nth: number) =>
          promise(() =>
            conversations
              .nth(nth)
              .locator(":scope > div > ol > li")
              .evaluateAll((all) =>
                all.map((row) => [...row.querySelectorAll("p")].map((each) => each.textContent)),
              ),
          );
        const drawn = [
          ["**hi** there"],
          ["Reply to: **hi** there"],
          ['acme/crashing-row-ui/crash: {"text":"a"}'],
          ["still here"],
          ["Reply to: still here"],
          ['acme-odd: {"n":1}'],
          ["and here"],
          ["Reply to: and here"],
        ];
        expect(yield* shown(0)).toStrictEqual(drawn);

        // Moving the tree to a new Space opens the session there: its tab in the first Space stays.
        // The second tab has the rows when it mounts. In the first they came later.
        yield* promise(() => tabIn(window, 0, "Sessions").click({ button: "right" }));
        yield* promise(() =>
          window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click(),
        );
        yield* promise(() => sessionRow(window, session).click());
        yield* settled(
          promise(() => conversations.count()),
          (count) => count === 2,
        );
        yield* settled(shown(1), (all) => all.length > 0);
        expect(yield* shown(1)).toStrictEqual(drawn);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows each message sent with Enter or Send in one row, and once pico/composer-ui is turned off and pico restarts, the same rows and one line in place of the message field, while the tree still opens a session",
    () =>
      Effect.gen(function* () {
        const { dir, home, release, env } = yield* picoHomeWith();
        const daemon = yield* startDaemon({ home, release, env });
        const script = yield* scriptOn(home);
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        const first = "01KDVDNA006WS0A7AS7VS1T4S1";
        const second = "01KDVDNA006WS0A7AS7VS1T4S2";
        for (const id of [first, second]) {
          const model = { provider: "anthropic", model: "claude-fable-5" };
          yield* script("pico/loop/create", { id, cwd: project, model });
          yield* script("pico/workspaces/open", { workspace, session: id });
        }
        const id = "01KDVDNAZ9GMVY4WD7SY5WZ004";
        yield* script("pico/loop/send", { session: second, id, text: "elsewhere" });

        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Sessions");
        const opened = (session: string) =>
          Effect.as(
            promise(() => sessionRow(window, session).click()),
            window.page.locator(`section[aria-label="Session ${session}"]`),
          );
        const rowsOf = (shown: Locator) =>
          texts(shown.locator('[aria-label="Conversation"] > div > ol > li p'));
        const status = statusOf(window);

        const shown = yield* opened(first);
        const field = shown.getByRole("textbox", { name: "Message" });
        const answered = (text: string) =>
          promise(() => shown.getByText(replyTo(text)).waitFor({ timeout: 5_000 }));
        yield* promise(() => field.fill("by enter"));
        yield* promise(() => field.press("Enter"));
        yield* answered("by enter");
        yield* promise(() => field.fill("by button"));
        yield* click(shown, "Send");
        yield* answered("by button");
        const rows = ["by enter", replyTo("by enter"), "by button", replyTo("by button")];
        expect(yield* rowsOf(shown)).toStrictEqual(rows);

        yield* daemon.stop;
        yield* settled(status, (now) => now === "Disconnected");
        const file = `${home}/user/pico.toml`;
        const off = '[plugins."@usepico/composer-ui"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        const restarted = yield* startDaemon({ home, release, env });
        expect(restarted.report).toMatch(
          /^@usepico\/composer-ui .* off +disabled in pico\.toml$/mu,
        );
        yield* settled(status, (now) => now === "Connected");
        const missing = shown.getByText("The message field is not available");
        yield* promise(() => missing.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => missing.count())).toBe(1);
        expect(yield* promise(() => shown.getByRole("textbox").count())).toBe(0);
        yield* settled(rowsOf(shown), (now) => now.length >= rows.length);
        expect(yield* rowsOf(shown)).toStrictEqual(rows);

        const other = yield* opened(second);
        yield* promise(() => other.getByText(replyTo("elsewhere")).waitFor({ timeout: 5_000 }));
        expect(yield* rowsOf(other)).toStrictEqual(["elsewhere", replyTo("elsewhere")]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows the notice of a job that failed as its first line, cut when it does not fit, and opens and closes the rest with the keyboard",
    () =>
      Effect.gen(function* () {
        const { dir, home, release, env } = yield* picoHomeWith();
        yield* startDaemon({ home, release, env });
        const script = yield* scriptOn(home);
        const session = "01KDVDNA006WS0A7AS7VS1T4S1";
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: session,
          cwd: project,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace, session });
        const command = `sleep 31; printf '* a\\n\\n# <tag>\\n'; seq 1 100; exit 1 # ${"long ".repeat(80)}`;
        yield* script("pico/shell/run", { session, cwd: project, command, timeout: 60 });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Sessions");
        yield* promise(() => sessionRow(window, session).click());
        const conversation = window.page.locator('[aria-label="Conversation"]');
        const row = conversation.locator('li[data-type="pico/conversation-ui/notice"]');
        const toggle = row.getByRole("button", {
          name: new RegExp(`^"sleep 31;.*" failed \\(pico/shell, job `, "u"),
        });
        yield* promise(() => toggle.waitFor({ timeout: 60_000 }));
        expect(yield* promise(() => row.textContent())).not.toContain("exit code 1");
        const firstLine = toggle.locator("span").first();
        const style = (property: "whiteSpace" | "textOverflow") =>
          promise(() => firstLine.evaluate((each, name) => getComputedStyle(each)[name], property));
        expect(yield* style("whiteSpace")).toBe("nowrap");
        expect(yield* style("textOverflow")).toBe("ellipsis");
        const width = (name: "scrollWidth" | "clientWidth") =>
          promise(() => firstLine.evaluate((each, key) => each[key], name));
        expect(yield* width("scrollWidth")).toBeGreaterThan(yield* width("clientWidth"));

        yield* promise(() => toggle.focus());
        yield* promise(() => toggle.press("Enter"));
        expect(yield* promise(() => toggle.getAttribute("aria-expanded"))).toBe("true");
        expect(yield* style("whiteSpace")).toBe("normal");
        expect(yield* width("scrollWidth")).toBeLessThanOrEqual(yield* width("clientWidth"));
        const body = row.locator("pre");
        const scroll = yield* promise(() =>
          body.evaluate((each) => {
            const style = getComputedStyle(each);
            const edges = [
              "paddingTop",
              "paddingBottom",
              "borderTopWidth",
              "borderBottomWidth",
            ] as const;
            return {
              scrollHeight: each.scrollHeight,
              clientHeight: each.clientHeight,
              content:
                each.getBoundingClientRect().height -
                edges.reduce((sum, edge) => sum + Number.parseFloat(style[edge]), 0),
              limit: Number.parseFloat(style.maxHeight),
            };
          }),
        );
        expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
        expect(scroll.limit).toBeGreaterThan(0);
        expect(scroll.content).toBeLessThanOrEqual(scroll.limit + 0.5);
        expect(yield* promise(() => body.textContent())).toContain("* a\n\n# <tag>\n");
        expect(yield* promise(() => row.textContent())).toContain("from pico/jobs");
        yield* promise(() => toggle.press(" "));
        expect(yield* promise(() => toggle.getAttribute("aria-expanded"))).toBe("false");
        expect(yield* promise(() => body.count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "draws a notice with the RowView a user plugin replaced it with, and the conversation and an opened steps row with its RowList, until that list throws, when pico's own list draws the conversation",
    () =>
      Effect.gen(function* () {
        const { dir, home, release, env } = yield* picoHomeWith(enabled("@acme/harbor-ui"));
        yield* startDaemon({ home, release, env });
        const script = yield* scriptOn(home);
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", { session: s1, entries: s1Entries });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        yield* script("pico/loop/notify", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WZ021",
          text: "tide table\nhigh at nine",
        });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromTree(window, s1);
        const conversation = window.page.locator('[aria-label="Conversation"]');
        const lists = conversation.getByLabel("Harbor list");
        yield* promise(() =>
          conversation.getByText(/^harbor notice /u).waitFor({ timeout: 10_000 }),
        );
        const data = yield* promise(() => conversation.getByText(/^harbor notice /u).textContent());
        expect(data).toContain('"firstLine":"tide table"');
        expect(data).not.toContain("high at nine");
        expect(yield* promise(() => lists.count())).toBe(1);

        yield* promise(() =>
          conversation
            .locator('li[data-type="pico/conversation-ui/steps"]')
            .first()
            .getByRole("button", { name: /^Worked for/u })
            .click(),
        );
        yield* settled(
          promise(() => lists.count()),
          (count) => count === 2,
        );

        yield* script("pico/loop/notify", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WZ022",
          text: "crash the list",
        });
        yield* promise(() =>
          conversation.getByText(/^harbor notice .*crash the list/u).waitFor({ timeout: 10_000 }),
        );
        yield* settled(
          promise(() => lists.count()),
          (count) => count === 0,
        );
        expect(yield* promise(() => conversation.getByText(/^harbor notice /u).count())).toBe(2);
        yield* promise(() =>
          conversation
            .locator('li[data-type="pico/conversation-ui/steps"]')
            .first()
            .getByRole("button", { name: /^Worked for/u })
            .click(),
        );
        yield* settled(
          promise(() => lists.count()),
          (count) => count === 1,
        );
        expect(
          yield* promise(() =>
            conversation.locator('li[data-type="pico/conversation-ui/notice"]').count(),
          ),
        ).toBe(2);
      }).pipe(Effect.scoped),
    180_000,
  );
});
