import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import {
  conversationOf,
  holdingSend,
  openSession,
  RewindHarbor,
  startRewindHome,
  userRow,
} from "../test/rewind-home.ts";
import { bottomFieldOf, pressEdit, reply, shot, untilShape, user } from "../test/edit-versions.ts";

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("an edit that pico did not get", (it) => {
  it.effect(
    "shows an edit that pico did not get as one filled bubble with its reason, Retry and Discard, and Retry leaves one rewind and one input (acceptance 10)",
    () =>
      Effect.gen(function* () {
        const gate = holdingSend("B2");
        const { home, window, entries, turn, stopDaemon, startAgain, session } =
          yield* startRewindHome(gate.beforeStart, gate.toml);
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => Bun.file(`${home.dir}/entered`).exists()),
          (entered) => entered,
          "60 seconds",
        );
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        yield* stopDaemon;
        const bubble = page.getByTestId("composer-ui/unsent-bubble");
        yield* promise(() => bubble.waitFor({ timeout: 60_000 }));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2", " (unsent)")]);
        const row = userRow(conversation, "B2");
        const words = yield* promise(() => row.innerText());
        expect(words.match(/B2/gu)).toHaveLength(1);
        expect(words).toContain("Sending failed");
        expect(yield* promise(() => page.getByTestId("composer-ui/unsent-retry").count())).toBe(1);
        expect(yield* promise(() => page.getByTestId("composer-ui/unsent-discard").count())).toBe(
          1,
        );
        yield* shot(window, "10-unsent");
        // The bottom Send is off while the slot holds the unsent message.
        expect(
          yield* promise(() =>
            page.getByTestId("composer-ui/row").locator("button[type=submit]").isDisabled(),
          ),
        ).toBe(true);
        yield* promise(() => Bun.write(`${home.dir}/release`, ""));
        yield* startAgain;
        yield* settled(statusOf(window), (status) => status === "Connected", "60 seconds");
        yield* promise(() => page.getByTestId("composer-ui/unsent-retry").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        expect(
          after.filter(({ kind, data }) => kind === "input" && data.text === "B2"),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows a pager at the end of a conversation whose edit was discarded after its rewind, also after a reload, so version 1 can be reached (design rule 3)",
    () =>
      Effect.gen(function* () {
        const gate = holdingSend("B2");
        const { home, window, entries, turn, stopDaemon, startAgain, session } =
          yield* startRewindHome(gate.beforeStart, gate.toml);
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => Bun.file(`${home.dir}/entered`).exists()),
          (entered) => entered,
          "60 seconds",
        );
        yield* stopDaemon;
        yield* promise(() =>
          page.getByTestId("composer-ui/unsent-bubble").waitFor({ timeout: 60_000 }),
        );
        yield* promise(() => Bun.write(`${home.dir}/release`, ""));
        yield* startAgain;
        yield* settled(statusOf(window), (status) => status === "Connected", "60 seconds");
        yield* promise(() => page.getByTestId("composer-ui/unsent-discard").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        expect(yield* promise(() => page.getByTestId("composer-ui/continues").innerText())).toBe(
          "Continues version 1",
        );
        yield* promise(() => page.reload());
        yield* untilShape(conversation, [user("A"), reply("A")]);
        const tail = page.getByTestId("conversation-ui/tail-pager");
        yield* promise(() => tail.waitFor());
        expect(yield* promise(() => tail.getByTestId("rewind-ui/position").innerText())).toBe(
          "2/2",
        );
        yield* shot(window, "tail-pager");
        yield* promise(() => tail.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "leaves one rewind and one input when a send from version 1 loses its connection after the rewind and is retried (acceptance 17)",
    () =>
      Effect.gen(function* () {
        const gate = holdingSend("D");
        const { home, window, entries, turn, stopDaemon, startAgain, session } =
          yield* startRewindHome(gate.beforeStart, gate.toml);
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("D"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => Bun.file(`${home.dir}/entered`).exists()),
          (entered) => entered,
          "60 seconds",
        );
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(2);
        yield* stopDaemon;
        const unsent = page.locator('[aria-label="Unsent message"]');
        yield* promise(() => unsent.waitFor({ timeout: 60_000 }));
        yield* promise(() => Bun.write(`${home.dir}/release`, ""));
        yield* startAgain;
        yield* settled(statusOf(window), (status) => status === "Connected", "60 seconds");
        yield* promise(() => unsent.getByRole("button", { name: "Retry" }).click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
          user("D"),
          reply("D"),
        ]);
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind")).toHaveLength(2);
        expect(
          after.filter(({ kind, data }) => kind === "input" && data.text === "D"),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
