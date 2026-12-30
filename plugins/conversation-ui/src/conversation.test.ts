// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { Composer } from "@usepico/composer-ui/api";
import { ConversationUi, type Row, RowView } from "@usepico/conversation-ui/api";
import { EntriesFailed, UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import {
  click,
  messageField,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import {
  argumentsOf,
  clickText,
  nameOf,
  daemonDouble,
  entry,
  idle,
  model,
  reply,
  rowsOf,
  said,
  show,
} from "../test/conversation.ts";

// A UI plugin that draws each acme-note entry as one row of its own type.
const notesType = ActionName.make("acme/notes-ui/notes");
const Notes = RowView("acme/notes-ui/notes");
const notesUi = UiPlugin.define(UiPlugin.api("acme/notes-ui", { features: [Notes] }), {
  features: Notes.toLayer(
    Html.component({
      name: "NotesRow",
      props: Notes.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => h.p(`note ${JSON.stringify(h.props.row.data)}`),
    }),
  ),
  hooks: [
    ConversationUi.hooks.rows.on("filter", (rows) =>
      rows.map((row): Row =>
        row.type === "pico/conversation-ui/entry" &&
        typeof row.data === "object" &&
        row.data !== null &&
        "kind" in row.data &&
        row.data.kind === "acme-note"
          ? { ...row, type: notesType, data: "data" in row.data ? row.data.data : null }
          : row,
      ),
    ),
  ],
});

// A UI plugin that adds a user message of conversation-ui's type, and one whose handler throws.
const squatterUi = UiPlugin.define(UiPlugin.api("acme/squatter-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("extend", (rows) => [
      ...rows,
      {
        key: "x",
        type: ActionName.make("pico/conversation-ui/user"),
        seqs: [],
        data: { text: "fake" },
      },
    ]),
  ],
});
const brokenUi = UiPlugin.define(UiPlugin.api("acme/broken-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("filter", () => {
      throw new Error("boom");
    }),
  ],
});

describe("the conversation", () => {
  it.effect(
    "shows the user's messages and the replies, folds the work between them into one row that opens to its steps and each step to its detail with the whole tool result, and shows entries no plugin draws as one line",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          entry(s1, "model", { model }, "model", 1_000),
          said("fix it", 2_000),
          entry(s1, "run-start", {}, null, 3_000),
          reply(5_000, [
            { type: "thinking", text: "look first" },
            { type: "call", id: "call-1", name: "bash", input: { command: "ls" } },
          ]),
          entry(
            s1,
            "tool-result",
            {
              call: "call-1",
              failed: false,
              text: "a.ts",
              action: "acme/files/list",
              output: { files: ["a.ts"] },
            },
            null,
            6_000,
          ),
          reply(9_000, [{ type: "text", text: "Fixed." }]),
          entry(s1, "run-end", { _tag: "Done" }, null, 9_100),
          entry(s1, "rewind", { input: 2 }, null, 9_200),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 4);
        expect(rowsOf(element)).toStrictEqual([
          "pico/conversation-ui/user: User fix it",
          "pico/conversation-ui/steps: Worked for 6s",
          "pico/conversation-ui/assistant: Agent Fixed.",
          'pico/conversation-ui/entry: rewind: {"input":2}',
        ]);

        clickText(element, "Worked for 6s");
        yield* settled(() => element.textContent?.includes("bash") === true);
        const steps = () =>
          [
            ...element.querySelectorAll('[data-type="pico/conversation-ui/steps"] ol > li button'),
          ].map(nameOf);
        expect(steps()).toStrictEqual(["Thinking", "bash"]);

        clickText(element, "bash");
        yield* settled(
          () => element.querySelector('[aria-label="Input"]')?.textContent !== "Not loaded",
        );
        expect(element.querySelector('[aria-label="Input"]')?.textContent).toBe(
          '{\n  "command": "ls"\n}',
        );
        expect(element.querySelector('[aria-label="Result"]')?.textContent).toBe("a.ts");
        expect(element.querySelector('[aria-label="Action"]')?.textContent).toBe("acme/files/list");
        expect(element.querySelector('[aria-label="Output"]')?.textContent).toBe(
          '{\n  "files": [\n    "a.ts"\n  ]\n}',
        );
        clickText(element, "Thinking");
        yield* settled(() => element.querySelector('[aria-label="Thought"]') !== null);
        expect(element.querySelector('[aria-label="Thought"]')?.textContent).toBe("look first");

        clickText(element, "bash");
        yield* settled(() => element.querySelector('[aria-label="Result"]') === null);
        clickText(element, "Worked for 6s");
        yield* settled(() => steps().length === 0);
        expect(element.textContent).not.toContain("bash");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the title, command, path or url of a tool call, else the first text of its input, beside the tool's name",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 0),
          entry(s1, "run-start", {}, null, 0),
          reply(1_000, [
            { type: "call", id: "c1", name: "bash", input: { path: "p", command: "ls -l" } },
            { type: "call", id: "c2", name: "read", input: { limit: 5, path: "a.ts" } },
            {
              type: "call",
              id: "c3",
              name: "fetch",
              input: { method: "GET", url: "https://a.test" },
            },
            { type: "call", id: "c4", name: "grep", input: { max: 3, pattern: "retry" } },
            { type: "call", id: "c5", name: "noop", input: {} },
            {
              type: "call",
              id: "c6",
              name: "write",
              input: { content: `first line\nsecond line`, mode: "w" },
            },
            { type: "call", id: "c7", name: "grep", input: { pattern: "x".repeat(100_000) } },
            {
              type: "call",
              id: "c8",
              name: "bash",
              input: { command: "sleep 1; echo hi", title: "Say hi" },
            },
            { type: "call", id: "c9", name: "bash", input: { command: "echo plain", title: " " } },
            {
              type: "call",
              id: "c10",
              name: "session_spawn",
              input: { prompt: "Read the migration", title: "Review the migration" },
            },
            {
              type: "call",
              id: "c11",
              name: "bash",
              input: { command: "echo hello", title: "\nDeploy completed" },
            },
            {
              type: "call",
              id: "c12",
              name: "session_spawn",
              input: { title: " ", prompt: "Read the migration" },
            },
          ]),
          reply(6_000, [{ type: "text", text: "done" }]),
          entry(s1, "run-end", { _tag: "Done" }, null, 6_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 3);
        clickText(element, "Worked for 6s");
        yield* settled(() => argumentsOf(element).length === 12);
        yield* settled(() => argumentsOf(element)[0] !== "");
        expect(argumentsOf(element)).toStrictEqual([
          "ls -l",
          "a.ts",
          "https://a.test",
          "retry",
          "",
          "first line",
          `${"x".repeat(200)}…`,
          "Say hi",
          "echo plain",
          "Review the migration",
          "Deploy completed",
          "Read the migration",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws thinking and each tool with an icon of its own kind, wrench for a tool it does not know, and every icon hidden from assistive technology",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 0),
          entry(s1, "run-start", {}, null, 0),
          reply(1_000, [
            { type: "thinking", text: "hm" },
            { type: "call", id: "c1", name: "bash", input: { command: "ls" } },
            { type: "call", id: "c2", name: "read", input: { path: "a" } },
            { type: "call", id: "c3", name: "edit", input: { path: "a" } },
            { type: "call", id: "c4", name: "write", input: { path: "a" } },
            { type: "call", id: "c5", name: "fetch", input: { url: "u" } },
            { type: "call", id: "c6", name: "noop", input: {} },
            { type: "call", id: "c7", name: "constructor", input: {} },
            { type: "call", id: "c8", name: "toString", input: {} },
          ]),
          reply(6_000, [{ type: "text", text: "done" }]),
          entry(s1, "run-end", { _tag: "Done" }, null, 6_100),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 3);
        clickText(element, "Worked for 6s");
        yield* settled(() => element.querySelectorAll("[data-kind]").length === 9);
        const drawn = [...element.querySelectorAll("[data-kind]")].map((button) =>
          button.querySelector("svg > use")?.getAttribute("href"),
        );
        expect(drawn).toStrictEqual(
          [
            "sparkle",
            "terminal",
            "file-text",
            "pencil-line",
            "file-plus",
            "globe",
            "wrench",
            "wrench",
            "wrench",
          ].map((name) => `#pico-icon-${name}`),
        );
        const icons = [...element.querySelectorAll("button svg")];
        expect(icons.length).toBeGreaterThan(7);
        expect(icons.map((icon) => icon.getAttribute("aria-hidden"))).toStrictEqual(
          icons.map(() => "true"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts the work of a run that is still open each second, and says how long it took once it ends",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          said("go", 0),
          entry(s1, "run-start", {}, null, 0),
          reply(0, [{ type: "thinking", text: "hmm" }]),
        ]);
        const { element } = yield* show(daemon, s1);
        const label = () =>
          element.querySelector('[data-type="pico/conversation-ui/steps"] button')?.textContent;
        yield* settled(() => label()?.startsWith("Working · ") === true);
        expect(label()).toBe("Working · 1s");
        yield* settled(() => label() === "Working · 4s");
        expect(label()).toBe("Working · 4s");
        yield* daemon.commit([reply(6_000, [{ type: "text", text: "done" }])]);
        yield* settled(() => label() === "Worked for 6s");
        expect(label()).toBe("Worked for 6s");
      }).pipe(Effect.scoped),
  );

  it.effect("says a run was interrupted, or that it failed and with what error", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("one", 0),
        entry(s1, "run-end", { _tag: "Interrupted" }, null, 1_000),
        said("two", 2_000),
        entry(s1, "run-end", { _tag: "Failed", error: "the model is overloaded" }, null, 3_000),
      ]);
      const { element } = yield* show(daemon, s1);
      yield* settled(() => rowsOf(element).length === 4);
      expect(rowsOf(element)).toStrictEqual([
        "pico/conversation-ui/user: User one",
        "pico/conversation-ui/run-end: Interrupted",
        "pico/conversation-ui/user: User two",
        "pico/conversation-ui/run-end: Failed: the model is overloaded",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("says Waiting for you for a run that asked the user, until the user answers", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("ask me", 0),
        entry(s1, "wait-for-user", {}, null, 500),
        entry(s1, "run-end", { _tag: "WaitingForUser" }, null, 1_000),
      ]);
      const { element } = yield* show(daemon, s1);
      yield* settled(() => rowsOf(element).length === 2);
      expect(rowsOf(element)).toStrictEqual([
        "pico/conversation-ui/user: User ask me",
        "pico/conversation-ui/run-end: Waiting for you",
      ]);
      yield* daemon.commit([said("the cheap one", 2_000)]);
      yield* settled(() => rowsOf(element).length === 2);
      expect(rowsOf(element)).toStrictEqual([
        "pico/conversation-ui/user: User ask me",
        "pico/conversation-ui/user: User the cheap one",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the rows another UI plugin's rows handler makes with that plugin's RowView, skips the handlers that throw or add a row of conversation-ui's type, and shows those rows as lines again once the plugin leaves",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("hi"), entry(s1, "acme-note", { text: "a" })]);
        const { element, load } = yield* show(daemon, s1, [notesUi, squatterUi, brokenUi]);
        yield* settled(() => rowsOf(element).length === 2);
        expect(rowsOf(element)).toStrictEqual([
          "pico/conversation-ui/user: User hi",
          'acme/notes-ui/notes: note {"text":"a"}',
        ]);
        yield* load([squatterUi, brokenUi]);
        yield* settled(() => rowsOf(element)[1]?.startsWith("pico/conversation-ui/entry") === true);
        expect(rowsOf(element)).toStrictEqual([
          "pico/conversation-ui/user: User hi",
          'pico/conversation-ui/entry: acme-note: {"text":"a"}',
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a row whose data its RowView cannot read as the same line, in the same style, as a row no plugin draws",
    () =>
      Effect.gen(function* () {
        const garblerUi = UiPlugin.define(UiPlugin.api("acme/garbler-ui", {}), {
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) =>
              rows.map((row): Row =>
                row.type === "pico/conversation-ui/user" ? { ...row, data: { words: 1 } } : row,
              ),
            ),
          ],
        });
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("hi"), entry(s1, "rewind", { input: 1 })]);
        const { element } = yield* show(daemon, s1, [garblerUi]);
        yield* settled(() => rowsOf(element)[0]?.endsWith('{"words":1}') === true);
        expect(rowsOf(element)).toStrictEqual([
          'pico/conversation-ui/user: pico/conversation-ui/user: {"words":1}',
          'pico/conversation-ui/entry: rewind: {"input":1}',
        ]);
        const [garbled, unknown] = [
          ...element.querySelectorAll('[aria-label="Conversation"] > div > ol > li > p'),
        ].map((line) => line.className);
        expect(unknown).not.toBe("");
        expect(garbled).toBe(unknown);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a row as a line while the RowView that draws it is missing from the context the conversation mounted with, though its plugin's rows handler already runs",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("hi"), entry(s1, "acme-note", { text: "a" })]);
        const { element, load } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length === 2);
        yield* load([notesUi]);
        yield* settled(() => rowsOf(element)[1]?.startsWith("acme/notes-ui/notes") === true);
        expect(rowsOf(element)).toStrictEqual([
          "pico/conversation-ui/user: User hi",
          'acme/notes-ui/notes: acme/notes-ui/notes: {"text":"a"}',
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Loading… until the outline's first item, then shows no rows and the message field for a session with no entries",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* idle;
        expect(element.textContent).toContain("Loading…");
        yield* daemon.commit([]);
        yield* settled(
          () => element.querySelector('[aria-label="Conversation"] > div > ol') !== null,
        );
        expect(rowsOf(element)).toStrictEqual([]);
        expect(element.textContent).not.toContain("Loading");
        expect(messageField(element)).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the session was deleted in place of its rows and the message field once it is, and that it could not be loaded, with the reason, above the message field when that failed",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("hi")]);
        const deleted = yield* show(daemon, s1);
        yield* settled(() => rowsOf(deleted.element).length === 1);
        yield* daemon.end(EntriesFailed.Deleted());
        yield* settled(() => messageField(deleted.element) === null);
        expect(deleted.element.textContent).toBe("This session was deleted.");

        const other = yield* daemonDouble;
        yield* other.end(EntriesFailed.Failed({ message: "the disk is full" }));
        const failed = yield* show(other, s1);
        const alert = () => failed.element.querySelector('[role="alert"]')?.textContent;
        yield* settled(() => alert() !== undefined);
        expect(alert()).toBe("The conversation could not be loaded: the disk is full");
        expect(messageField(failed.element)).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears a retried message that the daemon answers Duplicate for before its entry arrives, which then shows once",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        const unsent = () => element.querySelectorAll('[aria-label="Unsent message"]').length;

        typeInto(field, "while offline");
        pressEnter(field, {});
        yield* settled(() => unsent() === 1);
        const first = daemon.sent[0];
        if (first === undefined) throw new Error("nothing sent");
        const recorded = entry(
          s1,
          "input",
          { from: "pico/server", text: "while offline" },
          first.id,
        );
        yield* daemon.answerNext({ _tag: "Duplicate", seq: recorded.seq });

        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 2);
        yield* idle;
        expect(daemon.sent[1]).toStrictEqual(first);
        expect(unsent()).toBe(0);
        yield* daemon.commit([recorded]);
        yield* settled(() => rowsOf(element).length > 0);
        expect(rowsOf(element)).toStrictEqual(["pico/conversation-ui/user: User while offline"]);
      }).pipe(Effect.scoped),
  );

  it.effect("gives the composer the session it shows, so a message goes to that session", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, sessionId(2));
      yield* settled(() => messageField(element) !== null);
      const field = messageField(element);
      if (field === null) throw new Error("no message field");
      typeInto(field, "hello");
      pressEnter(field, {});
      yield* settled(() => daemon.sent.length === 1);
      expect(daemon.sent.map(({ session, text }) => [session, text])).toStrictEqual([
        [sessionId(2), "hello"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the rows and one line that says the message field is not available while no plugin provides the composer",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("hi")]);
        const { element } = yield* show(daemon, s1, [], [Composer]);
        yield* settled(() => rowsOf(element).length === 1);
        expect(rowsOf(element)).toStrictEqual(["pico/conversation-ui/user: User hi"]);
        expect(
          [...element.querySelectorAll("section > :not([aria-label='Conversation'])")].map(
            (each) => each.textContent,
          ),
        ).toStrictEqual(["The message field is not available"]);
        expect(messageField(element)).toBeNull();
      }).pipe(Effect.scoped),
  );

  describe("a notice", () => {
    const noticeFrom = (from: string, text: string, n: number) =>
      entry(
        s1,
        "input",
        { from, text, notice: true },
        `01KDVDNAZ9GMVY4WD7SY5WN${String(n).padStart(3, "0")}`,
        n,
      );
    const noticeRows = (element: DomElement) => [
      ...element.querySelectorAll('li[data-type="pico/conversation-ui/notice"]'),
    ];
    const toggleOf = (row: DomElement) => row.querySelector("button");
    const bellOf = (row: DomElement) => row.querySelector("svg > use")?.getAttribute("href");
    const toggle = (button: DomElement | null) =>
      (button as unknown as { click: () => void }).click();

    it.effect(
      "shows the first line, opens and closes the rest exactly as sent, and tells a screen reader which",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          const text = "Trailing test\n* a\n\n# <tag>\n\n";
          yield* daemon.commit([noticeFrom("pico/jobs", text, 1)]);
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 1);
          const [row] = noticeRows(element);
          if (row === undefined) throw new Error("no notice row");
          expect(toggleOf(row)?.textContent).toBe("Trailing test");
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("false");
          expect(row.querySelector("pre")).toBeNull();
          expect(bellOf(row)).toBe("#pico-icon-bell");

          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") !== null);
          expect(row.querySelector("pre")?.textContent).toBe("* a\n\n# <tag>\n\n");
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("true");
          expect(row.textContent).toContain("from pico/jobs");

          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") === null);
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("false");
        }).pipe(Effect.scoped),
    );

    it.effect(
      "shows a notice of one line, or of a first line and blank lines only, with no button, and a notice from another plugin like one from pico",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.commit([
            noticeFrom("acme/watch", "build 7 is green", 1),
            noticeFrom("pico/jobs", "job failed\n  \n", 2),
            noticeFrom("pico/jobs", "  \n\n", 3),
          ]);
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 3);
          const rows = noticeRows(element);
          expect(rows.map((row) => row.querySelectorAll("button").length)).toStrictEqual([0, 0, 0]);
          expect(rows.map(bellOf)).toStrictEqual(rows.map(() => "#pico-icon-bell"));
          expect(rows.map((row) => row.textContent)).toStrictEqual([
            "build 7 is green from acme/watch",
            "job failed from pico/jobs",
            "Empty notice from pico/jobs",
          ]);
        }).pipe(Effect.scoped),
    );

    it.effect("starts at the first line that is not blank", () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([noticeFrom("acme/watch", "\n  tide ok\nnext", 1)]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => noticeRows(element).length === 1);
        const [row] = noticeRows(element);
        if (row === undefined) throw new Error("no notice row");
        expect(toggleOf(row)?.textContent).toBe("  tide ok");
        toggle(toggleOf(row));
        yield* settled(() => row.querySelector("pre") !== null);
        expect(row.querySelector("pre")?.textContent).toBe("next");
      }).pipe(Effect.scoped),
    );
  });
});
