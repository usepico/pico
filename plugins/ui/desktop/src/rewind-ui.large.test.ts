import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { gating, releaseGate, replyTo } from "../test/pico.ts";
import { conversationOf, lastRequest, openSession, RewindHarbor } from "../test/rewind-home.ts";
import {
  bottomFieldOf,
  editFieldOf,
  pressEdit,
  reply,
  shape,
  shot,
  untilShape,
  user,
} from "../test/edit-versions.ts";

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("editing a message in place and turning between its versions", (it) => {
  it.effect(
    "edits B in place, turns between versions without writing, sends the edit, and goes on from version 1 from the bottom field (acceptance 1 to 4)",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, runEnds, turn, session, project } =
          yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* turn("C");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const bottom = bottomFieldOf(window);
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B"),
          reply("B"),
          user("C"),
          reply("C"),
        ]);
        yield* promise(() => bottom.click());
        yield* promise(() => page.keyboard.type("Then open a PR"));
        yield* shot(window, "1-before");
        const before = yield* entries;

        // 1. Edit B: the text stays in its row, 2/2 at once, what follows is gone, nothing is written.
        yield* pressEdit(window, conversation, "B");
        const edit = editFieldOf(window);
        yield* promise(() => edit.waitFor());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "2/2", " (editing)")]);
        expect(yield* promise(() => edit.evaluate((e) => e === document.activeElement))).toBe(true);
        expect((yield* entries).length).toBe(before.length);
        expect(yield* promise(() => page.getByTestId("composer-ui/kept-draft").innerText())).toBe(
          "Draft: Then open a PR",
        );
        yield* shot(window, "1-editing");

        // 2. Typing, then ‹ shows B, its reply and C again, and › finds the typed text.
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
          user("C"),
          reply("C"),
        ]);
        yield* shot(window, "2-version-1");
        expect((yield* entries).length).toBe(before.length);
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2", " (editing)")]);

        // 3. Send the edit as B2: one rewind, one input, 2/2, and the bottom field is as it was.
        yield* promise(() => edit.click());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        expect(
          after.filter(({ kind }) => kind === "input").map(({ data }) => data.text),
        ).toStrictEqual(["A", "B", "C", "B2"]);
        expect(lastRequest(home.requests, project)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "B2"],
        ]);
        expect(yield* promise(() => bottom.innerText())).toBe("Then open a PR");
        yield* shot(window, "3-sent");

        // 4. ‹ and send D from the bottom field: it says where it goes on, and the model reads version 1.
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
          user("C"),
          reply("C"),
        ]);
        const continues = page.getByTestId("composer-ui/continues");
        yield* promise(() => continues.waitFor());
        expect(yield* promise(() => continues.innerText())).toBe("Continues version 1");
        expect(
          yield* promise(() =>
            page.locator('[aria-describedby="continues-' + session + '"]').count(),
          ),
        ).toBe(1);
        yield* shot(window, "4-continues");
        yield* promise(() => bottom.click());
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("D"));
        const ends = (yield* runEnds).length;
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runEnds, (all) => all.length === ends + 1, "30 seconds");
        const request = lastRequest(home.requests, project);
        expect(request.slice(0, 6)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "B"],
          ["assistant", replyTo("B")],
          ["user", "C"],
          ["assistant", replyTo("C")],
        ]);
        expect(request).toHaveLength(7);
        expect(request[6]?.[1]).toMatch(
          /^The conversation went back to an earlier point\.[^]*\nD$/u,
        );
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
          user("C"),
          reply("C"),
          user("D"),
          reply("D"),
        ]);
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        // Version 2 is not the conversation, so a send from the bottom would continue it.
        expect(yield* promise(() => page.getByTestId("composer-ui/continues").innerText())).toBe(
          "Continues version 2",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps a run going in version 2 while version 1 shows, marks the arrow, and a send from version 1 stops that run once and leaves version 2 what it wrote (acceptance 5 and 16)",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, runEnds, runStarts, turn, session, project } =
          yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type(gating("B2")));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runStarts, (all) => all.length === 3, "30 seconds");
        yield* untilShape(conversation, [user("A"), reply("A"), user(gating("B2"), "2/2")]);
        const before = (yield* entries).length;

        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        const next = page.getByTestId("rewind-ui/next");
        expect(yield* promise(() => next.getAttribute("aria-label"))).toBe("Next version, running");
        expect(yield* promise(() => next.locator("i").getAttribute("data-mark"))).toBe("running");
        expect((yield* entries).length).toBe(before);
        expect((yield* runEnds).length).toBe(2);
        yield* shot(window, "5-running-mark");

        // 16. D from version 1 stops the run of version 2 once, and version 2 keeps the message it got.
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("D"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runEnds, (all) => all.length === 4, "30 seconds");
        const all = yield* entries;
        const kinds = all.map(({ kind, data }) =>
          kind === "input" ? `input ${String(data.text)}` : kind,
        );
        const fromB2 = kinds.slice(kinds.indexOf(`input ${gating("B2")}`));
        const secondRewind = fromB2.indexOf("rewind");
        // The run of version 2 ends once, before the rewind that takes it back, and D is the next input.
        expect(fromB2.slice(0, secondRewind).filter((kind) => kind === "run-end")).toHaveLength(1);
        expect(fromB2.slice(secondRewind).filter((kind) => kind.startsWith("input"))).toStrictEqual(
          ["input D"],
        );
        expect(all.filter(({ kind }) => kind === "rewind")).toHaveLength(2);
        const request = lastRequest(home.requests, project);
        expect(request.slice(0, 4)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "B"],
          ["assistant", replyTo("B")],
        ]);
        expect(request).toHaveLength(5);
        expect(request[4]?.[1]).toMatch(/\nD$/u);
        // Version 2 is still there, with its message.
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user(gating("B2"), "2/2"),
          "run-end: Interrupted",
        ]);
        releaseGate(gating("B2"));
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "stops a run that has written a step once from version 1, and version 2 keeps the step it wrote (acceptance 16)",
    () =>
      Effect.gen(function* () {
        const { window, entries, runEnds, runStarts, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        const running = "tool: sleep 120";
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type(running));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runStarts, (all) => all.length === 3, "30 seconds");
        // The run has written its thinking and the call of the command before version 1 is shown.
        yield* settled(
          entries,
          (all) =>
            all.some(
              ({ kind, data }) => kind !== "input" && JSON.stringify(data).includes("sleep 120"),
            ),
          "60 seconds",
        );
        const written = (all: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>) =>
          all.filter(
            ({ kind }) =>
              kind !== "input" && kind !== "rewind" && kind !== "run-start" && kind !== "run-end",
          ).length;
        const sinceB2 = (
          all: ReadonlyArray<{ readonly kind: string; readonly data: Record<string, unknown> }>,
        ) =>
          all.slice(all.findIndex(({ kind, data }) => kind === "input" && data.text === running));
        const steps = written(sinceB2(yield* entries));
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("D"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runEnds, (all) => all.length === 4, "60 seconds");
        const all = yield* entries;
        const kinds = all.map(({ kind, data }) =>
          kind === "input" ? `input ${String(data.text)}` : kind,
        );
        const fromB2 = kinds.slice(kinds.indexOf(`input ${running}`));
        expect(
          fromB2.slice(0, fromB2.indexOf("rewind")).filter((kind) => kind === "run-end"),
        ).toHaveLength(1);
        expect(steps).toBeGreaterThan(0);
        // What the run wrote before the stop is still in the session, between its input and the rewind.
        const between = all.slice(
          all.findIndex(({ kind, data }) => kind === "input" && data.text === running),
          all.findIndex(
            ({ kind }, at) =>
              kind === "rewind" && at > all.findIndex(({ data }) => data.text === running),
          ),
        );
        expect(written(between)).toBeGreaterThanOrEqual(steps);
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* settled(
          shape(conversation),
          (rows) =>
            rows.some((row) => row.startsWith("steps:")) && rows.at(-1) === "run-end: Interrupted",
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "lets the run of version 2 end while version 1 shows, and › then shows its finished reply (acceptance 5)",
    () =>
      Effect.gen(function* () {
        const { window, entries, runEnds, runStarts, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type(gating("B2 again")));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(runStarts, (all) => all.length === 3, "30 seconds");
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        const before = (yield* entries).length;
        releaseGate(gating("B2 again"));
        yield* settled(runEnds, (all) => all.length === 3, "30 seconds");
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        const next = page.getByTestId("rewind-ui/next");
        yield* settled(
          promise(() => next.getAttribute("aria-label")),
          (label) => label === "Next version",
          "30 seconds",
        );
        expect((yield* entries).length).toBeGreaterThan(before);
        yield* promise(() => next.click());
        yield* untilShape(
          conversation,
          [user(gating("B2 again"), "2/2")]
            .flatMap((row) => [user("A"), reply("A"), row, reply(gating("B2 again"))])
            .slice(0, 4),
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "turns in one window and leaves another window of the same session where it was, writing nothing (acceptance 6)",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, turn, session } = yield* RewindHarbor.start();
        yield* turn("A");
        yield* turn("B");
        const other = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(other), (shown) => shown.length === 1);
        yield* openSession(window, session);
        yield* openSession(other, session);
        const first = conversationOf(window);
        const second = conversationOf(other);
        yield* pressEdit(window, first, "B");
        yield* promise(() => window.page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => window.page.keyboard.type("B2"));
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* untilShape(first, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        yield* untilShape(second, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        // A window's read mark may add an entry of its own, so the turns are judged by what they would write.
        const writes = (all: ReadonlyArray<{ readonly kind: string }>) =>
          all.filter(({ kind }) => kind === "rewind" || kind === "input" || kind === "run-start")
            .length;
        const written = writes(yield* entries);

        yield* promise(() => window.page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(first, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* Effect.sleep("1 second");
        expect(yield* shape(second)).toStrictEqual([
          user("A"),
          reply("A"),
          user("B2", "2/2"),
          reply("B2"),
        ]);

        yield* promise(() => window.page.getByTestId("rewind-ui/next").click());
        yield* promise(() => other.page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(second, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* Effect.sleep("1 second");
        expect(yield* shape(first)).toStrictEqual([
          user("A"),
          reply("A"),
          user("B2", "2/2"),
          reply("B2"),
        ]);
        expect(writes(yield* entries)).toBe(written);
      }).pipe(Effect.scoped),
    300_000,
  );
});
