// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { settled } from "@usepico/composer-ui/testing";
import {
  ConversationUi,
  ToolContent,
  ToolLine,
  ToolView,
  type ToolLineProps,
  type ToolViewProps,
} from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { Markdown } from "@usepico/markdown-ui/api";
import { markdownUi } from "@usepico/markdown-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import {
  blocksOf,
  clickText,
  daemonDouble,
  entry,
  idle,
  nameOf,
  reply,
  said,
  show,
  stepsOf,
} from "../test/conversation.ts";

type Draw<P> = (h: Html.H<never>, props: P) => View.Content<never, Markdown | ToolContent>;
type DrawView = Draw<typeof ToolViewProps.Type>;
type DrawLine = Draw<typeof ToolLineProps.Type>;

const viewLayer = (type: string, draw: DrawView) => {
  const View = ToolView(type);
  return {
    feature: View,
    layer: View.toLayer(
      Html.component({
        name: "TestToolView",
        props: View.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({ init: () => ({}), update: ($) => $.model, view: (h) => draw(h, h.props) }),
    ),
  };
};

const lineLayer = (type: string, draw: DrawLine) => {
  const Line = ToolLine(type);
  return {
    feature: Line,
    layer: Line.toLayer(
      Html.component({
        name: "TestToolLine",
        props: Line.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({ init: () => ({}), update: ($) => $.model, view: (h) => draw(h, h.props) }),
    ),
  };
};

interface Looks {
  readonly view?: DrawView;
  readonly line?: DrawLine;
}

// A user plugin that draws the tools it names, each with the view and the line it gives.
const looks = (
  plugin: string,
  tools: Readonly<Record<string, Looks>>,
  hook: "init" | "extend" | "filter" = "extend",
) => {
  const typeOf = (tool: string) => `${plugin}/${tool.replaceAll("_", "-")}`;
  const parts = Object.entries(tools).flatMap(([tool, { view, line }]) => [
    ...(view === undefined ? [] : [viewLayer(typeOf(tool), view)]),
    ...(line === undefined ? [] : [lineLayer(typeOf(tool), line)]),
  ]);
  return UiPlugin.define(UiPlugin.api(plugin, { features: parts.map(({ feature }) => feature) }), {
    features: Layer.mergeAll(
      ...(parts.map(({ layer }) => layer) as unknown as [Layer.Layer<never>]),
    ) as never,
    hooks: [
      ConversationUi.hooks.tools.on(hook, (all) => [
        ...all,
        ...Object.keys(tools).map((tool) => ({
          tool,
          type: ActionName.make(typeOf(tool)),
        })),
      ]),
    ],
  });
};

const transcript = [
  said("go", 1_000),
  reply(2_000, [
    { type: "call", id: "a", name: "bash", input: { command: "ls -la" } },
    { type: "call", id: "b", name: "read", input: { path: "src/a.ts" } },
  ]),
  entry(s1, "tool-result", { call: "a", failed: false, text: "total 8" }, null, 2_100),
  entry(s1, "tool-result", { call: "b", failed: false, text: "const a = 1;" }, null, 2_200),
  reply(3_000, [{ type: "text", text: "done" }]),
  entry(s1, "run-end", { _tag: "Done" }, null, 3_100),
];

const press = (button: DomElement | undefined) =>
  (button as unknown as { click: () => void }).click();

const stepsButton = (element: DomElement) =>
  [...element.querySelectorAll("button")].find((b) => nameOf(b).startsWith("Work"));

const toolButtons = (element: DomElement) => [
  ...element.querySelectorAll('button[data-kind="tool"]'),
];

// Opens the work of the run, then each of its tool calls.
const open = (element: DomElement, calls: number) =>
  Effect.gen(function* () {
    yield* settled(() => stepsButton(element) !== undefined);
    press(stepsButton(element));
    yield* settled(() => toolButtons(element).length === calls);
    for (const button of toolButtons(element)) press(button);
  });

describe("the views of tools in a conversation", () => {
  it.effect(
    "draws one tool with a view that renders Markdown, and leaves the other as before",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(transcript);
        const shell = looks("acme/shell-ui", {
          bash: {
            view: (h, { name, input, result }) =>
              h.section.attr("data-view", name).children(
                h.pre.attr("data-input", "").children(JSON.stringify(input)),
                Markdown.render(h, {
                  key: "text",
                  props: { text: `**${result?.text ?? "running"}**` },
                  fallback: () => h.p("no markdown"),
                }),
              ),
          },
        });
        const { element } = yield* show(daemon, s1, [markdownUi, shell]);
        yield* open(element, 2);
        yield* settled(() => element.querySelector("[data-view]") !== null);
        yield* settled(() => element.querySelector("[data-view] strong") !== null);
        const view = element.querySelector('[data-view="bash"]');
        expect(view?.querySelector("[data-input]")?.textContent).toBe('{"command":"ls -la"}');
        expect(view?.querySelector("strong")?.textContent).toBe("total 8");
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "path": "src/a.ts"\n}',
          "Result: const a = 1;",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the line of a call in place of its icon, name and argument, keeps the button, its name, its description and the chevron, and opens today's content when only the line is given",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(transcript);
        const bar = looks("acme/bar-ui", {
          bash: {
            line: (h, { name, input }) =>
              h.span.attr("data-line", name).children(`$ ${JSON.stringify(input) ?? "not loaded"}`),
          },
        });
        yield* daemon.answering.close;
        const { element } = yield* show(daemon, s1, [bar]);
        yield* settled(() => stepsButton(element) !== undefined);
        press(stepsButton(element));
        yield* settled(() => stepsOf(element).length === 2);
        const bash = () => element.querySelector('button[aria-label="bash"]');
        yield* settled(() => bash()?.querySelector("[data-line]") !== null);
        expect(bash()?.querySelector("[data-line]")?.textContent).toBe("$ not loaded");
        yield* daemon.answering.open;
        yield* settled(() => bash()?.querySelector("[data-line]")?.textContent !== "$ not loaded");
        const line = bash()?.querySelector("[data-line]");
        expect(line?.textContent).toBe('$ {"command":"ls -la"}');
        expect(bash()?.querySelector("b")).toBeNull();
        expect(bash()?.querySelector("svg > use")?.getAttribute("href")).toBe(
          "#pico-icon-chevron-right",
        );
        const described = element.querySelector(
          `[id="${bash()?.getAttribute("aria-describedby")}"]`,
        );
        expect(described?.textContent).toBe("ls -la");
        expect(described?.hasAttribute("hidden")).toBe(true);
        expect(bash()?.getAttribute("aria-expanded")).toBe("false");
        const read = element.querySelector('button[aria-label="read"]');
        expect(read?.querySelector("b")?.textContent).toBe("read");
        expect(read?.querySelector("[data-line]")).toBeNull();
        clickText(element, "bash");
        yield* settled(() => bash()?.getAttribute("aria-expanded") === "true");
        yield* settled(() => blocksOf(element).length === 2);
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "command": "ls -la"\n}',
          "Result: total 8",
        ]);
        expect(bash()?.querySelector("[data-line]")).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a view only once the row is open and the input and the result text have loaded, with Loading… before, and with a null result while the call runs",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 1_000),
          reply(2_000, [{ type: "call", id: "a", name: "bash", input: { command: "sleep 5" } }]),
        ]);
        let draws = 0;
        const shell = looks("acme/shell-ui", {
          bash: {
            view: (h, { result }) => {
              draws += 1;
              return h.p
                .attr("data-view", "")
                .children(result === null ? "running" : `done: ${result.text}`);
            },
          },
        });
        yield* daemon.answering.close;
        const { element } = yield* show(daemon, s1, [shell]);
        yield* settled(() => stepsButton(element) !== undefined);
        press(stepsButton(element));
        yield* settled(() => stepsOf(element).length === 1);
        yield* idle;
        expect(draws).toBe(0);
        clickText(element, "bash");
        yield* settled(() => blocksOf(element).length > 0);
        expect(blocksOf(element)[0]).toBe("Input: Loading…");
        expect(element.querySelector("[data-view]")).toBeNull();
        yield* daemon.answering.open;
        yield* settled(() => element.querySelector("[data-view]") !== null);
        expect(element.querySelector("[data-view]")?.textContent).toBe("running");
        expect(blocksOf(element)).toStrictEqual([]);
        yield* daemon.answering.close;
        yield* daemon.commit([
          entry(s1, "tool-result", { call: "a", failed: false, text: "woke" }, null, 3_000),
        ]);
        yield* settled(() => element.querySelector("[data-view]") === null);
        yield* idle;
        expect(element.querySelector("[data-view]")).toBeNull();
        expect(blocksOf(element)[1]).toBe("Result: Loading…");
        yield* daemon.answering.open;
        yield* settled(() => element.querySelector("[data-view]")?.textContent === "done: woke");
        expect(element.querySelector("[data-view]")?.textContent).toBe("done: woke");
        clickText(element, "bash");
        yield* settled(() => element.querySelector("[data-view]") === null);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a call through tool_run with the view of the inner tool, its args as input and the action of its result, under the name tool_run",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 1_000),
          reply(2_000, [
            {
              type: "call",
              id: "a",
              name: "tool_run",
              input: { name: "todo_add", args: { title: "water the plants" } },
            },
            { type: "call", id: "b", name: "tool_run", input: { name: "other", args: {} } },
          ]),
          entry(
            s1,
            "tool-result",
            { call: "a", failed: false, text: "added", action: "acme/todo/add" },
            null,
            2_100,
          ),
          entry(s1, "tool-result", { call: "b", failed: false, text: "fine" }, null, 2_200),
          finishedRun(2_300),
        ]);
        const todo = looks("acme/todo-ui", {
          todo_add: {
            view: (h, { name, input, result }) =>
              h.p
                .attr("data-view", "")
                .children(`${name} ${JSON.stringify(input)} ${result?.action}`),
            line: (h, { name, input }) =>
              h.span.attr("data-line", "").children(`${name} ${JSON.stringify(input)}`),
          },
        });
        const { element } = yield* show(daemon, s1, [todo]);
        yield* open(element, 2);
        yield* settled(() => element.querySelector("[data-view]") !== null);
        expect(element.querySelector("[data-view]")?.textContent).toBe(
          'todo_add {"title":"water the plants"} acme/todo/add',
        );
        const runs = [...element.querySelectorAll('button[aria-label="tool_run"]')];
        expect(runs.map((run) => run.querySelector("[data-line]")?.textContent)).toStrictEqual([
          'todo_add {"title":"water the plants"}',
          undefined,
        ]);
        expect(runs[1]?.querySelector("b")?.textContent).toBe("tool_run");
        expect(
          element.querySelector(`[id="${runs[0]?.getAttribute("aria-describedby")}"]`)?.textContent,
        ).toBe("todo_add");
        expect(blocksOf(element).filter((block) => block.startsWith("Input"))).toStrictEqual([
          'Input: {\n  "name": "other",\n  "args": {}\n}',
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the later of two views for one tool with one warning that names the tool, both types and the one that shows, and no warning once a plugin drops the other, and one again when the conflict returns",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(transcript);
        const draw =
          (who: string): DrawView =>
          (h) =>
            h.p.attr("data-view", who).children(who);
        const first = looks("acme/a-ui", { bash: { view: draw("a") } });
        const second = looks("acme/b-ui", { bash: { view: draw("b") } });
        const { element, load } = yield* show(daemon, s1, [first, second]);
        yield* open(element, 2);
        yield* settled(() => element.querySelector("[data-view]") !== null);
        expect(element.querySelector("[data-view]")?.getAttribute("data-view")).toBe("b");
        yield* idle;
        const ours = () => warnings.filter((line) => line.includes("the tool bash has the views"));
        expect(ours()).toHaveLength(1);
        expect(ours()[0]).toContain("acme/a-ui/bash and acme/b-ui/bash");
        expect(ours()[0]).toContain("acme/b-ui/bash, the later one, shows");
        yield* load([first, second]);
        yield* idle;
        expect(ours()).toHaveLength(1);
        const taker = UiPlugin.define(UiPlugin.api("acme/taker-ui", {}), {
          hooks: [
            ConversationUi.hooks.tools.on("filter", (all) =>
              all.filter(({ type }) => type !== "acme/b-ui/bash"),
            ),
          ],
        });
        warnings.length = 0;
        yield* load([first, second, taker]);
        yield* settled(
          () => element.querySelector("[data-view]")?.getAttribute("data-view") === "a",
        );
        yield* idle;
        expect(ours()).toHaveLength(0);
        yield* load([first, second]);
        yield* settled(
          () => element.querySelector("[data-view]")?.getAttribute("data-view") === "b",
        );
        yield* idle;
        expect(ours()).toHaveLength(1);
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect(
    "skips a handler that adds a type of another plugin, lists a tool with the same type twice or throws, with a warning that names the plugin, and keeps the rest",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(transcript);
        const good = looks("acme/good-ui", {
          bash: { view: (h) => h.p.attr("data-view", "good").children("good") },
        });
        const thief = UiPlugin.define(UiPlugin.api("acme/thief-ui", {}), {
          hooks: [
            ConversationUi.hooks.tools.on("extend", (all) => [
              ...all,
              { tool: "read", type: ActionName.make("acme/good-ui/bash") },
            ]),
          ],
        });
        const twice = UiPlugin.define(UiPlugin.api("acme/twice-ui", {}), {
          hooks: [
            ConversationUi.hooks.tools.on("extend", (all) => [
              ...all,
              { tool: "read", type: ActionName.make("acme/twice-ui/read") },
              { tool: "read", type: ActionName.make("acme/twice-ui/read") },
            ]),
          ],
        });
        const crash = UiPlugin.define(UiPlugin.api("acme/crash-ui", {}), {
          hooks: [
            ConversationUi.hooks.tools.on("extend", () => {
              throw new Error("the handler crashed");
            }),
          ],
        });
        const { element } = yield* show(daemon, s1, [good, thief, twice, crash]);
        yield* open(element, 2);
        yield* settled(() => element.querySelector("[data-view]") !== null);
        yield* idle;
        expect(element.querySelectorAll("[data-view]")).toHaveLength(1);
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "path": "src/a.ts"\n}',
          "Result: const a = 1;",
        ]);
        for (const plugin of ["acme/thief-ui", "acme/twice-ui", "acme/crash-ui"])
          expect(warnings.some((line) => line.includes(`handler of ${plugin}`))).toBe(true);
        expect(warnings.some((line) => line.includes("handler of acme/good-ui"))).toBe(false);
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect(
    "shows today's content for a type nobody provides, a view that throws at its first draw and one that throws on a later draw, leaving the other rows as they are",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 1_000),
          reply(2_000, [
            { type: "call", id: "a", name: "bash", input: { command: "ls" } },
            { type: "call", id: "b", name: "read", input: { path: "x" } },
            { type: "call", id: "c", name: "write", input: { path: "y" } },
            { type: "call", id: "d", name: "fetch", input: { url: "u" } },
          ]),
          entry(s1, "tool-result", { call: "b", failed: false, text: "read it" }, null, 2_100),
        ]);
        const ghost = UiPlugin.define(UiPlugin.api("acme/ghost-ui", {}), {
          hooks: [
            ConversationUi.hooks.tools.on("extend", (all) => [
              ...all,
              { tool: "bash", type: ActionName.make("acme/ghost-ui/bash") },
            ]),
          ],
        });
        const crashes = looks("acme/crashes-ui", {
          read: {
            view: () => {
              throw new Error("the view crashed");
            },
            line: () => {
              throw new Error("the line crashed");
            },
          },
          write: {
            view: (h, { result }) => {
              if (result?.text === "wrote it") throw new Error("a later draw crashed");
              return h.p.attr("data-view", "write").children("fine");
            },
          },
          fetch: { view: (h) => h.p.attr("data-view", "fetch").children("fetched") },
        });
        const { element } = yield* show(daemon, s1, [ghost, crashes]);
        yield* open(element, 4);
        yield* settled(() => element.querySelector('[data-view="write"]') !== null);
        yield* daemon.commit([
          entry(s1, "tool-result", { call: "c", failed: false, text: "wrote it" }, null, 2_200),
        ]);
        yield* settled(() => blocksOf(element).length >= 6);
        yield* idle;
        expect(element.querySelector('[data-view="write"]')).toBeNull();
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "command": "ls"\n}',
          "Result: No result yet",
          'Input: {\n  "path": "x"\n}',
          "Result: read it",
          'Input: {\n  "path": "y"\n}',
          "Result: wrote it",
        ]);
        expect(element.querySelector('button[aria-label="read"] b')?.textContent).toBe("read");
        expect(element.querySelector('[data-view="fetch"]')?.textContent).toBe("fetched");
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect(
    "lets a view render today's content for a call it cannot draw, through ToolContent with its own props",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 1_000),
          reply(2_000, [{ type: "call", id: "a", name: "bash", input: { command: "false" } }]),
          entry(s1, "tool-result", { call: "a", failed: true, text: "exit 1" }, null, 2_100),
        ]);
        const shell = looks("acme/shell-ui", {
          bash: {
            view: (h, props) =>
              props.result?.failed === true
                ? ToolContent.render(h, {
                    key: "content",
                    props,
                    fallback: () => h.p("no content"),
                  })
                : h.p("fine"),
          },
        });
        const { element } = yield* show(daemon, s1, [shell]);
        yield* open(element, 1);
        yield* settled(() => blocksOf(element)[0]?.startsWith("Input: {") === true);
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "command": "false"\n}',
          "Result: Failed: exit 1",
        ]);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "shows a failed and a running call through tool_run as the model made them when its view renders ToolContent",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 1_000),
          reply(2_000, [
            {
              type: "call",
              id: "a",
              name: "tool_run",
              input: { name: "todo_add", args: { n: 1 } },
            },
            {
              type: "call",
              id: "b",
              name: "tool_run",
              input: { name: "todo_add", args: { n: 2 } },
            },
          ]),
          entry(s1, "tool-result", { call: "a", failed: true, text: "exit 1" }, null, 2_100),
        ]);
        const todo = looks("acme/todo-ui", {
          todo_add: {
            view: (h, props) =>
              ToolContent.render(h, { key: "content", props, fallback: () => h.p("no content") }),
          },
        });
        const { element } = yield* show(daemon, s1, [todo]);
        yield* open(element, 2);
        yield* settled(
          () => blocksOf(element).length === 4 && !blocksOf(element).join().includes("Not loaded"),
        );
        expect(blocksOf(element)).toStrictEqual([
          'Input: {\n  "name": "todo_add",\n  "args": {\n    "n": 1\n  }\n}',
          "Result: Failed: exit 1",
          'Input: {\n  "name": "todo_add",\n  "args": {\n    "n": 2\n  }\n}',
          "Result: No result yet",
        ]);
      }).pipe(Effect.scoped),
  );
});

const finishedRun = (at: number) => entry(s1, "run-end", { _tag: "Done" }, null, at);
