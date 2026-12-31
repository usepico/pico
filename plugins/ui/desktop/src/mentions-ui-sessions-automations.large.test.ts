import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeMention } from "@usepico/mentions/api";
import { a, b, inputsOf, open } from "../test/drafts.ts";
import { BuiltApp, quit } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import {
  closed,
  enabled,
  explained,
  listOf,
  opened,
  shapeOf,
  work,
} from "../test/mentions-window.ts";
import { pressNew, newPage } from "../test/new-session.ts";
import { FirstParty, scriptOn, startDaemon } from "../test/pico.ts";
import { writeFile } from "@usepico/ui-page/testing";

const sessionType = "pico/transcript/session";
const automationType = "pico/automation/automation";
const fileType = "pico/files-tools/file";
const scratch = "pico/retention/scratch";

const inputId = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WW${String(n).padStart(3, "0")}`;
const sessionAt = (n: number) => `01KDVDNA006WS0A7AS7VS1T4S${"CDEFGHJK"[n]}`;

type Script = Effect.Success<ReturnType<typeof scriptOn>>;

// Starts a session of the workspace demo, which the home's sessions are in, with a first message that gives it its title.
const started = (script: Script, workspace: string, id: string, n: number, text: string) =>
  Effect.gen(function* () {
    yield* script("pico/loop/create", {
      id,
      cwd: "/tmp",
      model: { provider: "anthropic", model: "claude-fable-5" },
    });
    yield* script("pico/workspaces/open", { workspace, session: id });
    yield* script("pico/loop/send", { session: id, id: inputId(n), text });
  });

const workspaceOf = (script: Script) =>
  Effect.map(
    script("pico/workspaces/list", {}),
    (all) =>
      (all as ReadonlyArray<{ id: string; name: string }>).find(({ name }) => name === "demo")
        ?.id ?? "",
  );

// The text of each user message of a request to the model.
const userTexts = (body: unknown) =>
  (body as { messages: ReadonlyArray<{ role: string; content: unknown }> }).messages
    .filter(({ role }) => role === "user")
    .map(({ content }) =>
      typeof content === "string"
        ? content
        : (content as ReadonlyArray<{ text?: string }>).map(({ text }) => text ?? "").join(""),
    );

const blocksOf = (text: string) =>
  [...text.matchAll(/<mention name="([^"]*)" type="([^"]*)">\n([^\n]*)\n<\/mention>/gu)].map(
    ([, name, type, body]) => [name, type, body],
  );

const groupsOf = (list: { groups: ReadonlyArray<string | null> }) => list.groups;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the Sessions and Automations groups of the list that @ opens in the message field", (it) => {
  it.effect(
    "lists the four groups in order, and sends a session, an automation and a file as three markers, expanded the same in every later request",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window, field, problems, section } = yield* opened("", undefined, [
          "plan.md",
        ]);
        const { page } = window;
        const script = yield* scriptOn(home.home);
        yield* script("pico/loop/send", { session: b, id: inputId(1), text: "Harbor tide log" });
        yield* settled(
          Effect.sync(() => home.requests.length),
          (count) => count >= 1,
        );
        const dir = work(home.dir);
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@"));
        const all = yield* explained(
          window,
          problems,
          settled(listOf(window), (list) => list.groups.length === 4),
        );
        expect(groupsOf(all)).toStrictEqual(["Skills", "Files", "Sessions", "Automations"]);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => page.keyboard.press("Backspace"));

        const pick = (query: string, label: string, group: string) =>
          explained(
            window,
            problems,
            Effect.gen(function* () {
              yield* promise(() => page.keyboard.type(query));
              yield* settled(listOf(window), (list) => list.options.includes(label));
              const heading = page
                .locator('[role="group"]')
                .filter({ has: page.locator('[role="option"]').filter({ hasText: label }) })
                .first();
              expect(yield* promise(() => heading.getAttribute("aria-label"))).toBe(group);
              yield* promise(() =>
                page.locator('[role="option"]').filter({ hasText: label }).first().click(),
              );
            }),
          );
        yield* pick("@tide", "Harbor tide log", "Sessions");
        yield* pick("@scratch", "scratch", "Automations");
        yield* pick("@plan", "plan.md", "Files");
        yield* settled(shapeOf(field), (text) => text === "[Harbor tide log] [scratch] [plan.md] ");
        yield* promise(() => page.keyboard.type("go"));
        yield* promise(() => page.keyboard.press("Enter"));
        const markers = [
          writeMention({ label: "Harbor tide log", type: sessionType, id: b }),
          writeMention({ label: "scratch", type: automationType, id: scratch }),
          writeMention({ label: "plan.md", type: fileType, id: `${dir}/plan.md` }),
        ];
        expect(
          (yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1))[0],
        ).toBe(`${markers.join(" ")} go +0`);
        const chips = section.getByLabel("User").locator("[data-mention]");
        yield* promise(() => chips.last().waitFor());
        expect(yield* promise(() => chips.allInnerTexts())).toStrictEqual([
          "@Harbor tide log",
          "@scratch",
          "@plan.md",
        ]);
        const first = () =>
          home.requests
            .map(({ body }) => userTexts(body))
            .filter((texts) => texts.some((text) => text.includes("<mention")))
            .map((texts) => texts.find((text) => text.includes("<mention")) ?? "");
        const sentOnce = yield* settled(Effect.sync(first), (all) => all.length >= 1);
        const expected = sentOnce[0] ?? "";
        expect(expected.startsWith("@Harbor tide log @scratch @plan.md go")).toBe(true);
        expect(blocksOf(expected)).toStrictEqual([
          ["@Harbor tide log", sessionType, b],
          ["@scratch", automationType, scratch],
          ["@plan.md", fileType, `${dir}/plan.md`],
        ]);

        let sent = 1;
        const again = (why: string) =>
          Effect.gen(function* () {
            sent += 1;
            yield* script("pico/loop/send", {
              session: a,
              id: inputId(100 + sent),
              text: `again ${why}`,
            });
            const seen = yield* settled(
              Effect.sync(() =>
                home.requests.filter(({ body }) => userTexts(body).includes(`again ${why}`)),
              ),
              (all) => all.length >= 1,
            );
            const body = seen.at(-1)?.body;
            expect(userTexts(body)[0], why).toBe(expected);
          });
        yield* again("before anything");
        yield* script("pico/titles/set", { session: b, title: "Renamed harbor log" });
        yield* again("after the rename");
        yield* script("pico/loop/send", { session: b, id: inputId(2), text: "one more" });
        yield* again("after the session ran again");
        yield* script("pico/loop/archive", { session: b, archived: true });
        yield* again("after the archive");
        yield* script("pico/loop/delete", { session: b });
        yield* again("after the delete");
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* writeFile(`${home.home}/user/pico.toml`, enabled("pico/retention", false));
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        const script2 = yield* scriptOn(home.home);
        sent += 1;
        yield* script2("pico/loop/send", {
          session: a,
          id: inputId(100 + sent),
          text: "again after the plugin is off",
        });
        const seen = yield* settled(
          Effect.sync(() =>
            home.requests.filter(({ body }) =>
              userTexts(body).includes("again after the plugin is off"),
            ),
          ),
          (all) => all.length >= 1,
        );
        expect(userTexts(seen.at(-1)?.body)[0]).toBe(expected);
        yield* quit(window);
        console.warn("RUN markers", Bun.inspect(markers), "expanded", Bun.inspect(expected));
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "lists sessions whose titles hold brackets, parentheses, a backslash, an emoji, Chinese, a raw marker or 1,000 characters, and two of one title, each sent as its own id",
    () =>
      Effect.gen(function* () {
        const { home, window, field, problems } = yield* opened("", undefined, ["plan.md"]);
        const { page } = window;
        const script = yield* scriptOn(home.home);
        const workspace = yield* workspaceOf(script);
        const dir = work(home.dir);
        const raw = writeMention({ label: "plan.md", type: fileType, id: `${dir}/plan.md` });
        const long = `longest${"x".repeat(1100)}`;
        const titles = [
          {
            word: "quarterly",
            title: "Quarterly [Q3] (draft) review",
            label: "Quarterly [Q3] (draft) review",
          },
          {
            word: "backslash",
            title: "backslash C:\\harbor\\logs",
            label: "backslash C:\\harbor\\logs",
          },
          { word: "chart", title: "Tide \u{1F30A} chart", label: "Tide \u{1F30A} chart" },
          {
            word: "\u6e2f\u53e3",
            title: "\u4f60\u597d \u6e2f\u53e3 \u8ba1\u5212",
            label: "\u4f60\u597d \u6e2f\u53e3 \u8ba1\u5212",
          },
          { word: "rawmark", title: `rawmark ${raw} soon`, label: "rawmark @plan.md soon" },
          { word: "longest", title: long, label: `longest${"x".repeat(52)}\u2026` },
          { word: "dock", title: "Dock lights", label: "Dock lights" },
          { word: "dock", title: "Dock lights", label: "Dock lights" },
        ];
        const ids = titles.map((_, at) => sessionAt(at));
        for (const [at, { title }] of titles.entries())
          yield* started(script, workspace, ids[at] as string, 10 + at, title);
        yield* settled(
          Effect.sync(() => home.requests.length),
          (count) => count >= titles.length,
        );
        yield* promise(() => field.click());
        const expectedMarkers: Array<string> = [];
        for (const [at, { word, label }] of titles.entries()) {
          if (at === 6) break;
          yield* explained(
            window,
            problems,
            Effect.gen(function* () {
              yield* promise(() => page.keyboard.type(`@${word}`));
              yield* settled(listOf(window), (list) => list.options.includes(label));
              yield* promise(() =>
                page.locator('[role="option"]').filter({ hasText: label }).first().click(),
              );
            }),
          );
          expectedMarkers.push(writeMention({ label, type: sessionType, id: ids[at] as string }));
        }
        // Two sessions of one title: both rows, told apart by their detail.
        yield* promise(() => page.keyboard.type("@dock"));
        const docks = yield* settled(
          listOf(window),
          (list) => list.options.filter((text) => text === "Dock lights").length === 2,
        );
        expect(docks.options.filter((text) => text === "Dock lights")).toHaveLength(2);
        const details = yield* promise(() =>
          page
            .locator('[role="option"]')
            .filter({ hasText: "Dock lights" })
            .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? "")),
        );
        expect(new Set(details).size).toBe(2);
        expect(details.every((text) => text.includes("demo \u00b7 Created"))).toBe(true);
        const second = page.locator('[role="option"]').filter({ hasText: "Dock lights" }).nth(1);
        yield* promise(() => second.click());
        const shape = yield* explained(
          window,
          problems,
          settled(shapeOf(field), (text) => text.endsWith("[Dock lights] ")),
        );
        expect(shape.split("] [").length).toBe(7);
        yield* promise(() => page.keyboard.type("go"));
        yield* promise(() => page.keyboard.press("Enter"));
        const [stored] = yield* settled(
          inputsOf(home.home, a),
          (messages) => messages.length === 1,
        );
        const text = stored ?? "";
        expect(text.slice(0, expectedMarkers.join(" ").length + 1)).toBe(
          `${expectedMarkers.join(" ")} `,
        );
        const dockMarker =
          text.slice(expectedMarkers.join(" ").length + 1).split(" go +0")[0] ?? "";
        expect(
          [ids[6], ids[7]].map((id) =>
            writeMention({ label: "Dock lights", type: sessionType, id: id ?? "" }),
          ),
        ).toContain(dockMarker);
        const request = yield* settled(
          Effect.sync(() =>
            home.requests
              .map(({ body }) => userTexts(body))
              .filter((texts) =>
                texts.some((each) => each.includes('type="pico/transcript/session"')),
              )
              .map(
                (texts) =>
                  texts.find((each) => each.includes('type="pico/transcript/session"')) ?? "",
              ),
          ),
          (all) => all.length >= 1,
        );
        const blocks = blocksOf(request[0] ?? "");
        expect(blocks.map(([name]) => name)).toStrictEqual([
          ...titles.slice(0, 6).map(({ label }) => `@${label}`),
          "@Dock lights",
        ]);
        expect(blocks.slice(0, 6).map(([, type, body]) => [type, body])).toStrictEqual(
          ids.slice(0, 6).map((id) => [sessionType, id]),
        );
        console.warn("RUN stored", Bun.inspect(text), "blocks", Bun.inspect(blocks));
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "mentions a session and an automation in a new session with no workspace",
    () =>
      Effect.gen(function* () {
        const { home, window, problems } = yield* opened();
        const { page } = window;
        const script = yield* scriptOn(home.home);
        yield* script("pico/loop/send", { session: b, id: inputId(1), text: "Harbor tide log" });
        yield* pressNew(window);
        const { field } = newPage(window);
        yield* promise(() => field.click());
        for (const [query, label] of [
          ["@tide", "Harbor tide log"],
          ["@scratch", "scratch"],
        ] as const)
          yield* explained(
            window,
            problems,
            Effect.gen(function* () {
              yield* promise(() => page.keyboard.type(query));
              yield* settled(listOf(window), (list) => list.options.includes(label));
              yield* promise(() => page.keyboard.press("Enter"));
            }),
          );
        yield* settled(shapeOf(field), (text) => text === "[Harbor tide log] [scratch] ");
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  for (const off of ["@usepico/mentions-ui", "@usepico/mentions", "@usepico/palette-ui"])
    it.effect(
      `keeps the session list and a conversation working with ${off} off`,
      () =>
        Effect.gen(function* () {
          const { window, field } = yield* opened(enabled(off, false));
          yield* open(window, a);
          yield* promise(() => field.click());
          yield* promise(() => window.page.keyboard.type("@"));
          yield* Effect.sleep("300 millis");
          if (off === "@usepico/palette-ui")
            yield* promise(() => window.page.keyboard.press("Escape"));
          else expect((yield* listOf(window)).text).toBeNull();
          yield* closed(window);
          console.warn(`RUN sessions tree and conversation with ${off} off`);
          yield* quit(window);
        }).pipe(Effect.scoped),
      300_000,
    );
});
