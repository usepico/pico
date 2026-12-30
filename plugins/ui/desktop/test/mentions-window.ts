// A desktop window over a home whose sessions hold three skills, and what a test reads of its message field and its list.
import { mkdir } from "node:fs/promises";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { writeMention } from "@usepico/mentions/api";
import { a, conversation, open, project, showTree } from "./drafts.ts";
import { BuiltApp, envWith, openApp } from "./electron.ts";
import { promise, settled } from "./layout-window.ts";

// The guide plugin adds write-plugin to every list of skills.
export const skillNames = ["harbor-review", "harbor-deploy", "kelp-notes"];
export const moreSkills = Array.from(
  { length: 12 },
  (_, at) => `reef-${String(at).padStart(2, "0")}`,
);

// The project folder of the sessions holds three skills, which the model's request lists too.
const withSkills = (dir: string, names: ReadonlyArray<string> = skillNames) =>
  Effect.promise(() =>
    Promise.all(
      names.map((name) =>
        Bun.write(
          `${dir}/.agents/skills/${name}/SKILL.md`,
          `---\nname: ${name}\ndescription: Skill ${name} for tests\n---\nSteps.\n`,
        ),
      ),
    ),
  );

export const skillMarker = (dir: string, name: string) =>
  writeMention({
    label: name,
    type: "pico/skills/skill",
    id: `${dir}/.agents/skills/${name}/SKILL.md`,
  });

// The text of the last message of a request to the model.
export const requestTextOf = (body: unknown) => {
  const { messages } = body as { messages: ReadonlyArray<{ content: unknown }> };
  const content = messages.at(-1)?.content;
  return typeof content === "string"
    ? content
    : (content as ReadonlyArray<{ text?: string }>).map(({ text }) => text ?? "").join("");
};

export const enabled = (name: string, on = true) => `[plugins."${name}"]\nenabled = ${on}\n`;

// The workspace of the sessions has the folder work as its project: a test puts the files it wants found in it, and
// the empty folder keeps the Files group out of the lists of the tests about skills.
export const work = (dir: string) => `${dir}/work`;

export const opened = (
  extraToml = "",
  names: ReadonlyArray<string> = skillNames,
  files: ReadonlyArray<string> = [],
) =>
  Effect.gen(function* () {
    const { home, daemon } = yield* project(extraToml, (dir) => [work(dir)]);
    yield* withSkills(home.dir, names);
    yield* Effect.promise(() => mkdir(work(home.dir), { recursive: true }));
    yield* Effect.promise(() =>
      Promise.all(files.map((file) => Bun.write(`${work(home.dir)}/${file}`, "text\n"))),
    );
    const userData = yield* tempDir;
    const window = yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    const problems: Array<string> = [];
    window.page.on("console", (message) => problems.push(message.text()));
    yield* showTree(window);
    yield* open(window, a);
    const sections = conversation(window, a);
    return { home, daemon, window, userData, problems, ...sections };
  });

// The field's lines, a chip as [label], and the pieces of text around it as they are in the DOM.
export const shapeOf = (field: ReturnType<typeof conversation>["field"]) =>
  promise(() =>
    field.evaluate((element) =>
      [...element.querySelectorAll("p")]
        .map((line) =>
          [...line.childNodes]
            .filter((node) => (node as HTMLElement).className?.includes?.("ProseMirror-") !== true)
            .map((node) =>
              (node as HTMLElement).dataset?.mention !== undefined
                ? `[${(node as HTMLElement).innerText.slice(1)}]`
                : node.textContent,
            )
            .join(""),
        )
        .join("\n"),
    ),
  );

export const listOf = (window: { readonly page: import("playwright").Page }) =>
  promise(() =>
    window.page.evaluate(() => ({
      groups: [
        ...document.querySelectorAll(
          '[role="listbox"][aria-label="Suggestions"]:not([hidden]) [role="group"]',
        ),
      ].map((group) => group.getAttribute("aria-label")),
      options: [
        ...document.querySelectorAll(
          '[role="listbox"][aria-label="Suggestions"]:not([hidden]) [role="option"]',
        ),
      ].map((option) => option.querySelector("span")?.textContent ?? ""),
      selected: [
        ...document.querySelectorAll(
          '[role="listbox"][aria-label="Suggestions"]:not([hidden]) [aria-selected="true"]',
        ),
      ].map((option) => option.querySelector("span")?.textContent ?? ""),
      text:
        [...document.querySelectorAll('[role="listbox"][aria-label="Suggestions"]:not([hidden])')]
          .map((list) => list.textContent ?? "")
          .find((text) => text !== "") ?? null,
    })),
  );

// Says what the window shows when a wait fails, since a timeout alone names only the last value.
export const explained = <A, E, R>(
  window: { readonly page: import("playwright").Page },
  problems: ReadonlyArray<string>,
  wait: Effect.Effect<A, E, R>,
  expected = "",
) =>
  Effect.catchCause(wait, () =>
    Effect.flatMap(
      promise(() =>
        window.page.evaluate(() => [
          document.activeElement?.getAttribute("aria-label") ?? "none",
          (document.querySelector("[data-message-field]") as HTMLElement | null)?.innerText ?? "",
          getSelection()?.anchorNode?.nodeName ?? "",
        ]),
      ),
      (lists) =>
        Effect.die(
          new Error(Bun.inspect({ expected, problems: problems.slice(-12), state: lists })),
        ),
    ),
  );

export const shown = (window: { readonly page: import("playwright").Page }, options: number) =>
  settled(listOf(window), (list) => list.options.length === options);

export const closed = (window: { readonly page: import("playwright").Page }) =>
  settled(listOf(window), (list) => list.text === null);

// Delays each message between the window and pico by `oneWay` ms in each direction, and loads the page again so that
// the delay holds from its first call. A call then takes 2 * oneWay more.
export const slowPico = ({ page }: { readonly page: import("playwright").Page }, oneWay: number) =>
  Effect.andThen(
    promise(() =>
      page.routeWebSocket(/.*/u, (client) => {
        const server = client.connectToServer();
        client.onMessage((message) => void setTimeout(() => server.send(message), oneWay));
        server.onMessage((message) => void setTimeout(() => client.send(message), oneWay));
        server.onClose(() => void client.close());
      }),
    ),
    promise(() => page.reload()),
  );

// Starts recording what the list of @ shows each time it changes: [ms since the start, what it shows].
export const recordList = ({ page }: { readonly page: import("playwright").Page }) =>
  promise(() =>
    page.evaluate(() => {
      const w = window as unknown as { __list: Array<[number, string]> };
      w.__list = [];
      const start = performance.now();
      const shownNow = () => {
        const list = [
          ...document.querySelectorAll('[role="listbox"][aria-label="Suggestions"]'),
        ].find((one) => !(one as HTMLElement).hidden);
        if (list === undefined) return "hidden";
        const rows = [...list.querySelectorAll("div > span:first-child")].map(
          (one) => one.textContent,
        );
        const live = list.querySelector('[role="option"]') !== null;
        return `${live ? "live" : list.textContent?.startsWith("Loading") === true ? "loading" : "stale"}: ${rows.join(", ") || list.textContent}`;
      };
      let last = "";
      new MutationObserver(() => {
        const now = shownNow();
        if (now !== last) {
          last = now;
          w.__list.push([Math.round(performance.now() - start), now]);
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }),
  );

export const recorded = ({ page }: { readonly page: import("playwright").Page }) =>
  promise(() =>
    page.evaluate(() => (window as unknown as { __list: Array<[number, string]> }).__list),
  );
