// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  daemonDouble,
  entry,
  labelsSeen,
  listRenders,
  messageField,
  pressEnter,
  rowsOf,
  seqsOf,
  sessionId,
  settled,
  show,
  treeOf,
  typeInto,
  workspace,
} from "../test/ui.ts";

const s0 = sessionId(0);
const s1 = sessionId(1);
const s2 = sessionId(2);
const s3 = sessionId(3);
const s4 = sessionId(4);
const s5 = sessionId(5);
const s6 = sessionId(6);
const s7 = sessionId(7);
const s9 = sessionId(9);

describe("the session tree", () => {
  it.effect(
    "groups each workspace that is not archived with its sessions in the order they opened there, leaves out sessions in no workspace and sessions that no longer exist, and follows each list as it changes",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        const old = workspace(2, "old", true);
        const empty = workspace(3, "empty");
        yield* daemon.set.workspaces([demo, old, empty]);
        yield* daemon.set.members(demo.id, [s2, s1]);
        yield* daemon.set.members(old.id, [s9]);
        yield* daemon.set.sessions([
          { id: s0, cwd: "/tmp/other" },
          { id: s1, cwd: "/tmp/demo" },
          { id: s2, cwd: "/tmp/demo" },
          { id: s9, cwd: "/tmp/old" },
        ]);
        const element = yield* show(daemon.layer, null);
        yield* settled(() => treeOf(element).length > 0);
        expect(treeOf(element)).toStrictEqual([
          ["demo", `${s2} /tmp/demo`, `${s1} /tmp/demo`],
          ["empty"],
        ]);
        expect(element.querySelector('section[aria-label="empty"]')?.textContent).toBe(
          "emptyNo sessions",
        );

        yield* daemon.set.sessions([
          { id: s0, cwd: "/tmp/other" },
          { id: s1, cwd: "/tmp/demo" },
          { id: s2, cwd: "/tmp/demo" },
          { id: s3, cwd: "/tmp/demo" },
          { id: s9, cwd: "/tmp/old" },
        ]);
        yield* daemon.set.members(demo.id, [s2, s1, s3]);
        yield* settled(() => treeOf(element)[0]?.length === 4);
        expect(treeOf(element)).toStrictEqual([
          ["demo", `${s2} /tmp/demo`, `${s1} /tmp/demo`, `${s3} /tmp/demo`],
          ["empty"],
        ]);

        yield* daemon.set.workspaces([demo, old, empty, workspace(4, "later")]);
        yield* daemon.set.sessions([
          { id: s0, cwd: "/tmp/other" },
          { id: s2, cwd: "/tmp/demo" },
          { id: s3, cwd: "/tmp/demo" },
        ]);
        const expected = [["demo", `${s2} /tmp/demo`, `${s3} /tmp/demo`], ["empty"], ["later"]];
        yield* settled(() => JSON.stringify(treeOf(element)) === JSON.stringify(expected));
        expect(treeOf(element)).toStrictEqual(expected);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no child session, whatever workspace it opened in and whether its parent shows",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        const old = workspace(2, "old", true);
        yield* daemon.set.workspaces([demo, old]);
        yield* daemon.set.members(demo.id, [s1, s4, s2, s5, s6, s7]);
        yield* daemon.set.members(old.id, [s9, s3]);
        yield* daemon.set.children([
          { parent: s1, child: s4 },
          { parent: s0, child: s5 },
          { parent: s9, child: s6 },
          { parent: s4, child: s7 },
          { parent: s2, child: s3 },
        ]);
        yield* daemon.set.sessions(
          [s0, s1, s2, s3, s4, s5, s6, s7, s9].map((id) => ({ id, cwd: "/tmp/demo" })),
        );
        const element = yield* show(daemon.layer, null);
        yield* settled(() => treeOf(element).length > 0);
        expect(treeOf(element)).toStrictEqual([["demo", `${s1} /tmp/demo`, `${s2} /tmp/demo`]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never shows a child when the children list drops it before the workspace and session lists do, as when the child is deleted",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const demo = workspace(1, "demo");
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s1, s4]);
        yield* daemon.set.children([{ parent: s1, child: s4 }]);
        yield* daemon.set.sessions([s1, s4].map((id) => ({ id, cwd: "/tmp/demo" })));
        const element = yield* show(daemon.layer, null);
        yield* settled(() => treeOf(element).length > 0);
        const seen = yield* labelsSeen(element);

        yield* daemon.set.children([]);
        yield* daemon.set.sessions([s1, s4, s3].map((id) => ({ id, cwd: "/tmp/demo" })));
        yield* daemon.set.members(demo.id, [s1, s4, s3]);
        yield* settled(() => seen.has(`${s3} /tmp/demo`));
        expect(treeOf(element)).toStrictEqual([["demo", `${s1} /tmp/demo`, `${s3} /tmp/demo`]]);

        yield* daemon.set.members(demo.id, [s1, s3]);
        yield* daemon.set.sessions([s1, s3].map((id) => ({ id, cwd: "/tmp/demo" })));
        yield* settled(() => false);
        expect(treeOf(element)).toStrictEqual([["demo", `${s1} /tmp/demo`, `${s3} /tmp/demo`]]);
        expect([...seen]).toStrictEqual([`${s1} /tmp/demo`, `${s3} /tmp/demo`]);
      }).pipe(Effect.scoped),
  );

  it.effect("opens a clicked session's chat beside the tree", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const demo = workspace(1, "demo");
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0]);
      yield* daemon.set.sessions([{ id: s0, cwd: "/tmp/demo" }]);
      const element = yield* show(daemon.layer, null);
      yield* settled(() => element.querySelector("nav button") !== null);
      click(element, "nav button");
      yield* settled(() => daemon.opened.length > 0);
      expect(daemon.opened).toStrictEqual([
        { feature: "pico/sessions/chat", props: { session: s0 }, where: "beside" },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("the session chat", () => {
  it.effect(
    "shows each entry once in seq order, also when the transcript is followed again from the start, with inputs and replies as text and other entries as their kind",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = [
          entry(
            s1,
            "model",
            { model: { provider: "anthropic", model: "claude-fable-5" } },
            "model",
          ),
          entry(
            s1,
            "input",
            { from: "pico/server", text: "hi\nthere" },
            "01KDVDNAZ9GMVY4WD7SY5WWXA1",
          ),
          entry(s1, "run-start", {}),
          entry(s1, "model-result", {
            _tag: "Reply",
            model: { provider: "anthropic", model: "claude-fable-5" },
            content: [
              { type: "thinking", text: "plan" },
              { type: "text", text: "Hello" },
              { type: "call", id: "call-1", name: "bash", input: {} },
              { type: "text", text: "again" },
            ],
            stop: "end",
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
            seen: 2,
          }),
          entry(
            s1,
            "input",
            { from: "pico/jobs", text: "job done", notice: true },
            "01KDVDNAZ9GMVY4WD7SY5WWXA2",
          ),
          entry(s1, "input", { text: 3 }, "01KDVDNAZ9GMVY4WD7SY5WWXA3"),
          entry(s1, "acme/note", { anything: true }),
        ];
        yield* daemon.follow(first);
        const element = yield* show(daemon.layer, s1);
        yield* settled(() => rowsOf(element).length === first.length);
        const shown = [
          "model",
          "User | hi\nthere",
          "run-start",
          "Agent | Hello\n\nagain | Called bash",
          "Notice from pico/jobs | job done",
          "input",
          "acme/note",
        ];
        expect(rowsOf(element)).toStrictEqual(shown);

        const later = entry(s1, "model-result", {
          _tag: "Error",
          model: { provider: "anthropic", model: "claude-fable-5" },
          error: { _tag: "Overflow", message: "too long" },
          seen: 9,
        });
        yield* daemon.follow([...first, later]);
        yield* settled(() => rowsOf(element).length > first.length);
        expect(rowsOf(element)).toStrictEqual([...shown, "Agent | The model failed: too long"]);
        expect(seqsOf(element)).toStrictEqual([...first, later].map(({ seq }) => seq));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each entry once when follow starts over in the middle of a group it delivers",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [a, b, c] = [1, 2, 3].map((i) => entry(s1, "acme/note", { i }));
        if (a === undefined || b === undefined || c === undefined) throw new Error("no entries");
        yield* daemon.follow([a, b, a, b, c]);
        const element = yield* show(daemon.layer, s1);
        yield* settled(() => rowsOf(element).length >= 3);
        expect(seqsOf(element)).toStrictEqual([a.seq, b.seq, c.seq]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows an empty transcript and the message field for a session with no entries", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const element = yield* show(daemon.layer, s1);
      yield* settled(() => element.querySelector('ol[aria-label="Transcript"]') !== null);
      expect(element.querySelector('ol[aria-label="Transcript"]')?.children).toHaveLength(0);
      expect(element.textContent).not.toContain("Loading");
      expect(messageField(element)).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("shows a transcript that arrives one entry at a time in a few renders", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const many = Array.from({ length: 500 }, (_, i) => entry(s1, "acme/note", { i }));
      yield* daemon.follow(many);
      const element = yield* show(daemon.layer, s1);
      const renders = yield* listRenders(element);
      yield* settled(() => rowsOf(element).length === many.length);
      expect(seqsOf(element)).toStrictEqual(many.map(({ seq }) => seq));
      expect(renders()).toBeLessThan(50);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the message on Enter or Send and clears the field, keeps Shift+Enter and Enter during a composition as typing, and sends no blank message",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const element = yield* show(daemon.layer, s1);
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
        const element = yield* show(daemon.layer, s1);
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
        const element = yield* show(daemon.layer, s1);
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
        expect(rowsOf(element)).toStrictEqual(["User | while offline"]);
      }).pipe(Effect.scoped),
  );
});
