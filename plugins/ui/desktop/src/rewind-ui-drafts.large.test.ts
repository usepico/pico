import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { boxOf } from "../test/palette-home.ts";
import { typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { pictures } from "../test/files-ui-pictures.ts";
import {
  conversationOf,
  gapUnder,
  hasLoaded,
  openSession,
  RewindHarbor,
  userRow,
} from "../test/rewind-home.ts";
import { editFieldOf, pressEdit, reply, untilShape, user } from "../test/edit-versions.ts";

layer(Layer.mergeAll(BuiltApp.layer, RewindHarbor.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the edits of a message and what is sent from them", (it) => {
  it.effect(
    "keeps the edits of two messages apart from each other and from the bottom field, through a reload, drops one on Discard and an unchanged one on Escape (acceptance 7 and 8)",
    () =>
      Effect.gen(function* () {
        const { window, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* untilShape(conversation, [user("A"), reply("A"), user("B"), reply("B")]);
        const before = (yield* entries).length;

        yield* pressEdit(window, conversation, "B");
        yield* promise(() => page.keyboard.type(" edited"));
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B edited", "2/2", " (editing)"),
        ]);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        expect(
          yield* promise(() => page.getByTestId("rewind-ui/next").getAttribute("aria-label")),
        ).toBe("Next version, not sent");

        yield* pressEdit(window, conversation, "A");
        yield* promise(() => page.keyboard.type(" also"));
        yield* untilShape(conversation, [user("A also", "2/2", " (editing)")]);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* untilShape(conversation, [
          user("A", "1/2"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
        ]);

        // A reload forgets the view but not the edits.
        yield* promise(() => page.reload());
        yield* untilShape(conversation, [
          user("A", "1/2"),
          reply("A"),
          user("B", "1/2"),
          reply("B"),
        ]);
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [
          user("A", "1/2"),
          reply("A"),
          user("B edited", "2/2", " (editing)"),
        ]);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => userRow(conversation, "A").getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [user("A also", "2/2", " (editing)")]);
        expect((yield* entries).length).toBe(before);

        // Discard drops the edit of A and its pager; Escape on an unchanged edit of A drops it too.
        yield* promise(() => page.getByTestId("composer-ui/edit-discard").click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        yield* pressEdit(window, conversation, "A");
        yield* untilShape(conversation, [user("A", "2/2", " (editing)")]);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* untilShape(conversation, [user("A"), reply("A"), user("B", "1/2"), reply("B")]);
        expect((yield* entries).length).toBe(before);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "carries the image and the mention of an edited message through the arrows, a reload and the send (acceptance 9)",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        const image = yield* script("pico/images/add", {
          session,
          data: Buffer.from(pictures.png).toString("base64"),
        });
        const text = "look at [@review](mention:pico/skills/skill?id=%2Fsrv%2Freview.md) please";
        yield* turn("A");
        yield* Effect.asVoid(
          script("pico/loop/send", {
            session,
            id: "01KDVDNAZ9GMVY4WD7SY5WWX01",
            text,
            images: [image as never],
          }),
        );
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-end").length),
          (count) => count === 2,
          "30 seconds",
        );
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "review");
        const edit = editFieldOf(window);
        const thumbnails = page
          .getByTestId("composer-ui/edit-form")
          .getByTestId("composer-ui/attached-image");
        const holds = Effect.gen(function* () {
          yield* settled(
            promise(() => edit.innerText()),
            (value) => value.includes("@review"),
          );
          yield* settled(
            promise(() => thumbnails.count()),
            (count) => count === 1,
          );
          yield* settled(hasLoaded(thumbnails), (loaded) => loaded);
        });
        yield* holds;
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* settled(
          promise(() => edit.count()),
          (count) => count === 0,
        );
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* holds;
        yield* promise(() => page.reload());
        yield* settled(
          promise(() => page.getByTestId("rewind-ui/next").count()),
          (count) => count === 1,
          "30 seconds",
        );
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* holds;
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "input").length),
          (count) => count === 3,
          "30 seconds",
        );
        const last = (yield* entries).findLast(({ kind }) => kind === "input");
        expect(last?.data).toMatchObject({ text, images: [image] });
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "edits the newest message of the user from Mod+K, skipping a notice, and fails with one line in a session with no message (Edit last message)",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* openSession(window, session);
        const command = Effect.gen(function* () {
          yield* press(window, mod("k"));
          yield* promise(() => boxOf(window).waitFor());
          yield* typeInBox(window, "Edit last");
          yield* promise(() =>
            boxOf(window).getByRole("option").filter({ hasText: "Edit last message" }).click(),
          );
        });
        yield* command;
        yield* promise(() => page.getByText("There is no message to edit.").waitFor());
        expect(yield* promise(() => editFieldOf(window).count())).toBe(0);
        const before = (yield* entries).length;

        yield* turn("A");
        yield* turn("B");
        yield* script("pico/loop/notify", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWNTC",
          text: "report",
          start: 1,
        });
        yield* promise(() => page.getByRole("button", { name: "History" }).click());
        const search = page.getByRole("searchbox", { name: "Search sessions" });
        yield* promise(() => search.click());
        yield* command;
        const edit = editFieldOf(window);
        yield* promise(() => edit.waitFor());
        expect(yield* promise(() => edit.innerText())).toBe("B");
        expect(yield* promise(() => edit.evaluate((e) => e === document.activeElement))).toBe(true);
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(0);
        expect((yield* entries).length).toBeGreaterThan(before);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "unarchives an archived session when the edited message is sent, as a plain send does",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* openSession(window, session);
        yield* script("pico/loop/archive", { session, archived: true });
        const conversation = conversationOf(window);
        yield* pressEdit(window, conversation, "A");
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("A2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* untilShape(conversation, [user("A2", "2/2"), reply("A2")]);
        const archives = (yield* entries).filter(({ kind }) => kind === "archive");
        expect(archives.map(({ data }) => data)).toStrictEqual([
          { archived: true },
          { archived: false },
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the gap of 17 px between a message and the steps row after it, with Edit and the steps toggle both clickable over their shared line, the steps opened or not",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        yield* turn("tool: echo hi");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const message = userRow(conversation, "tool: echo hi");
        const steps = conversation.locator('[data-type="pico/conversation-ui/steps"]');
        yield* promise(() => steps.waitFor());
        const gap = gapUnder(message, steps);
        expect(yield* gap).toBeCloseTo(17, 1);

        const toggle = steps.getByRole("button", { name: /Worked for/u });
        const edit = message.getByTestId("rewind-ui/edit");
        for (const open of [false, true]) {
          yield* promise(() => message.hover());
          yield* promise(() => edit.click({ trial: true }));
          yield* promise(() => toggle.click());
          yield* settled(
            promise(() => toggle.getAttribute("aria-expanded")),
            (value) => value === String(!open),
          );
          expect(yield* gap).toBeCloseTo(17, 1);
        }
      }).pipe(Effect.scoped),
    300_000,
  );
});
