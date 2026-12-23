// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, type Row, RowView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import {
  click,
  clickText,
  daemonDouble,
  entry,
  listRenders,
  messageField,
  pressEnter,
  rowsOf,
  sessionId,
  settled,
  show,
  typeInto,
} from "../test/conversation.ts";

const s1 = sessionId(1);
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const reply = (at: number, content: ReadonlyArray<Schema.Json>) =>
  entry(
    s1,
    "model-result",
    { _tag: "Reply", model, content, stop: "end", usage, seen: 1 },
    null,
    at,
  );

let inputs = 0;
const said = (text: string, at = 0) =>
  entry(
    s1,
    "input",
    { from: "pico/server", text },
    `01KDVDNAZ9GMVY4WD7SY5WW${String(++inputs).padStart(3, "0")}`,
    at,
  );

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
        yield* daemon.follow([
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
          [...element.querySelectorAll('[data-type="pico/conversation-ui/steps"] ol > li')].map(
            (step) => step.textContent,
          );
        expect(steps()).toStrictEqual(["Thinking", "bash"]);

        clickText(element, "bash");
        yield* settled(() => element.querySelector('[aria-label="Result"]') !== null);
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
    "counts the work of a run that is still open each second, and says how long it took once it ends",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.follow([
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
        yield* daemon.follow([reply(6_000, [{ type: "text", text: "done" }])]);
        yield* settled(() => label() === "Worked for 6s");
        expect(label()).toBe("Worked for 6s");
      }).pipe(Effect.scoped),
  );

  it.effect("says a run was interrupted, or that it failed and with what error", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.follow([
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

  it.effect(
    "draws the rows another UI plugin's rows handler makes with that plugin's RowView, skips the handlers that throw or add a row of conversation-ui's type, and shows those rows as lines again once the plugin leaves",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.follow([said("hi"), entry(s1, "acme-note", { text: "a" })]);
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
        yield* daemon.follow([said("hi"), entry(s1, "rewind", { input: 1 })]);
        const { element } = yield* show(daemon, s1, [garblerUi]);
        yield* settled(() => rowsOf(element)[0]?.endsWith('{"words":1}') === true);
        expect(rowsOf(element)).toStrictEqual([
          'pico/conversation-ui/user: pico/conversation-ui/user: {"words":1}',
          'pico/conversation-ui/entry: rewind: {"input":1}',
        ]);
        const [garbled, unknown] = [
          ...element.querySelectorAll('[aria-label="Conversation"] > ol > li > p'),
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
        yield* daemon.follow([said("hi"), entry(s1, "acme-note", { text: "a" })]);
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
    "shows each entry once when follow starts over in the middle of a group it delivers",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [a, b, c] = [1, 2, 3].map((i) => said(`m${i}`, i));
        if (a === undefined || b === undefined || c === undefined) throw new Error("no entries");
        yield* daemon.follow([a, b, a, b, c]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => rowsOf(element).length >= 3);
        expect(rowsOf(element)).toStrictEqual([
          "pico/conversation-ui/user: User m1",
          "pico/conversation-ui/user: User m2",
          "pico/conversation-ui/user: User m3",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows no rows and the message field for a session with no entries", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1);
      yield* settled(() => element.querySelector('[aria-label="Conversation"] > ol') !== null);
      expect(rowsOf(element)).toStrictEqual([]);
      expect(element.textContent).not.toContain("Loading");
      expect(messageField(element)).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("shows a transcript that arrives one entry at a time in a few renders", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const many = Array.from({ length: 500 }, (_, i) => entry(s1, "acme-note", { i }));
      yield* daemon.follow(many);
      const { element } = yield* show(daemon, s1);
      const renders = yield* listRenders(element);
      yield* settled(() => rowsOf(element).length === many.length);
      expect(renders()).toBeLessThan(50);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the message on Enter or Send and clears the field, keeps Shift+Enter and Enter during a composition as typing, and sends no blank message",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");

        typeInto(field, "hello");
        yield* settled(() => field.value === "hello");
        expect(pressEnter(field, { shiftKey: true })).toBe(false);
        expect(pressEnter(field, { isComposing: true })).toBe(false);
        expect(pressEnter(field, { keyCode: 229 })).toBe(false);
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent).toStrictEqual([]);

        expect(pressEnter(field, {})).toBe(true);
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent).toStrictEqual([
          {
            session: s1,
            id: expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u),
            text: "hello",
          },
        ]);
        yield* settled(() => field.value === "");
        expect(field.value).toBe("");

        typeInto(field, "   ");
        pressEnter(field, {});
        typeInto(field, "second");
        yield* settled(() => field.value === "second");
        click(element, 'button[type="submit"]');
        yield* settled(() => daemon.sent.length === 2);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["hello", "second"]);
        expect(new Set(daemon.sent.map(({ id }) => id)).size).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps each message it could not send apart from the field with the reason, and Retry sends it again with the same id while Discard drops it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        yield* daemon.answerNext({ _tag: "Offline", reason: "pico/server stopped" });
        const { element } = yield* show(daemon, s1);
        yield* settled(() => messageField(element) !== null);
        const field = messageField(element);
        if (field === null) throw new Error("no message field");
        const unsent = () =>
          [...element.querySelectorAll('[aria-label="Unsent message"]')].map((each) =>
            [...each.querySelectorAll("p")].map((part) => part.textContent),
          );

        typeInto(field, "first draft");
        pressEnter(field, {});
        typeInto(field, "second draft");
        yield* settled(() => unsent().length === 1);
        expect(unsent()).toStrictEqual([[`Sending failed: no session ${s1}`, "first draft"]]);
        expect(field.value).toBe("second draft");

        pressEnter(field, {});
        yield* settled(() => unsent().length === 2);
        expect(unsent()).toStrictEqual([
          [`Sending failed: no session ${s1}`, "first draft"],
          ["Sending failed: pico/server stopped", "second draft"],
        ]);
        expect(field.value).toBe("");

        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 3);
        expect(daemon.sent[2]).toStrictEqual(daemon.sent[0]);
        yield* settled(() => unsent().length === 1);
        expect(unsent()).toStrictEqual([["Sending failed: pico/server stopped", "second draft"]]);

        click(element, '[aria-label="Unsent message"] button:last-of-type');
        yield* settled(() => unsent().length === 0);
        expect(unsent()).toStrictEqual([]);
        expect(daemon.sent).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clears a retried message that the daemon recorded before the failure, which shows once",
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
        yield* daemon.follow([recorded]);
        yield* daemon.answerNext({ _tag: "Duplicate", seq: recorded.seq });

        click(element, '[aria-label="Unsent message"] button');
        yield* settled(
          () => daemon.sent.length === 2 && unsent() === 0 && rowsOf(element).length > 0,
        );
        expect(daemon.sent[1]).toStrictEqual(first);
        expect(unsent()).toBe(0);
        expect(rowsOf(element)).toStrictEqual(["pico/conversation-ui/user: User while offline"]);
      }).pipe(Effect.scoped),
  );
});
