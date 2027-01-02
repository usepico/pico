import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { conversationOf, openSession, RewindHarbor, userRow } from "../test/rewind-home.ts";
import {
  bottomFieldOf,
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
})("the versions of a message", (it) => {
  it.effect(
    "shows a message edited three times as 4/4, each version with its own later messages, and an edit inside an older version with a pager of its own (acceptance 11)",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* turn("C");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const editAndSend = (from: string, to: string) =>
          Effect.gen(function* () {
            yield* pressEdit(window, conversation, from);
            yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
            yield* promise(() => page.keyboard.type(to));
            yield* promise(() => page.keyboard.press("Enter"));
          });
        yield* editAndSend("B", "B2");
        yield* untilShape(conversation, [user("A"), reply("A"), user("B2", "2/2"), reply("B2")]);
        yield* promise(() => bottomFieldOf(window).click());
        yield* promise(() => page.keyboard.type("C2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B2", "2/2"),
          reply("B2"),
          user("C2"),
          reply("C2"),
        ]);
        yield* editAndSend("B2", "B3");
        yield* untilShape(conversation, [user("A"), reply("A"), user("B3", "3/3"), reply("B3")]);
        yield* editAndSend("B3", "B4");
        yield* untilShape(conversation, [user("A"), reply("A"), user("B4", "4/4"), reply("B4")]);
        const previous = page.getByTestId("rewind-ui/previous");
        yield* promise(() => previous.click());
        yield* untilShape(conversation, [user("A"), reply("A"), user("B3", "3/4"), reply("B3")]);
        yield* promise(() => previous.click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B2", "2/4"),
          reply("B2"),
          user("C2"),
          reply("C2"),
        ]);
        yield* shot(window, "11-version-2");
        yield* promise(() => previous.click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B", "1/4"),
          reply("B"),
          user("C"),
          reply("C"),
        ]);
        yield* promise(() => page.getByTestId("rewind-ui/next").click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B2", "2/4"),
          reply("B2"),
          user("C2"),
          reply("C2"),
        ]);
        // An edit inside version 2 of B has a pager of its own, and going on from it makes version 2 the conversation.
        yield* editAndSend("C2", "C3");
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B2", "2/4"),
          reply("B2"),
          user("C3", "2/2"),
          reply("C3"),
        ]);
        yield* promise(() => userRow(conversation, "C3").getByTestId("rewind-ui/previous").click());
        yield* untilShape(conversation, [
          user("A"),
          reply("A"),
          user("B2", "2/4"),
          reply("B2"),
          user("C2", "1/2"),
          reply("C2"),
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows two versions of one message with a job report between the rewind and the second message as one pager with 2 versions (acceptance 15)",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session, send } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        const log = yield* entries;
        const b = log.findIndex(({ kind, data }) => kind === "input" && data.text === "B");
        const before = log[b - 1]?.seq;
        yield* script("pico/rewind/to", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWRW1",
          after: before as number,
        });
        const newest = (yield* entries).at(-1)?.seq;
        yield* script("pico/loop/notify", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWNTD",
          text: "the build finished",
          start: newest as number,
        });
        yield* send("B2");
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-end").length),
          (count) => count >= 3,
          "30 seconds",
        );
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* settled(
          promise(() => page.getByTestId("rewind-ui/pager").count()),
          (count) => count === 1,
          "30 seconds",
        );
        expect(yield* promise(() => page.getByTestId("rewind-ui/position").innerText())).toBe(
          "2/2",
        );
        yield* promise(() => page.getByTestId("rewind-ui/previous").click());
        yield* settled(shape(conversation), (rows) => rows.some((row) => row === user("B", "1/2")));
        expect(yield* promise(() => page.getByTestId("rewind-ui/pager").count())).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the right numbers for a message whose versions lie above the rows a long session loads first (acceptance 18)",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, session } = yield* RewindHarbor.start();
        const { page } = window;
        const model = { provider: "anthropic", model: "claude-fable-5" };
        const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
        const turnOf = (n: string, key: string) => [
          { kind: "input", key, data: { from: "pico/server", text: n } },
          { kind: "run-start", data: {} },
          {
            kind: "model-result",
            data: {
              _tag: "Reply",
              model,
              content: [{ type: "text", text: `answer ${n}` }],
              stop: "end",
              usage,
              seen: 1,
            },
          },
          { kind: "run-end", data: { _tag: "Done" } },
        ];
        const write = (all: ReadonlyArray<unknown>) =>
          script("pico/transcript/write", { session, entries: all as never });
        yield* write([
          ...turnOf("A", "01KDVDNAZ9GMVY4WD7SY5WN001"),
          ...turnOf("B", "01KDVDNAZ9GMVY4WD7SY5WN002"),
        ]);
        const written = yield* entries;
        const endOfA = written.findLast(
          ({ kind }, index) => kind === "run-end" && index < written.length - 1,
        );
        yield* script("pico/rewind/to", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WN0RW",
          after: endOfA?.seq as number,
        });
        yield* write(turnOf("B2", "01KDVDNAZ9GMVY4WD7SY5WN003"));
        for (let at = 0; at < 1200; at += 100)
          yield* write(
            Array.from({ length: 100 }, (_, k) =>
              turnOf(
                `filler ${at + k}`,
                `01KDVDNAZ9GMVY4WD7SY5WM${String(at + k).padStart(3, "0")}`,
              ),
            ).flat(),
          );
        // A read holds at most 1000 entries, so the session is longer than one page of a window's load.
        expect((yield* entries).length).toBe(1000);
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* settled(
          promise(() => page.getByText("answer filler 1199").count()),
          (count) => count > 0,
          "60 seconds",
        );
        const scroller = page.locator('[aria-label="Conversation"]');
        yield* settled(
          Effect.gen(function* () {
            yield* promise(() => scroller.evaluate((e) => void (e.scrollTop = -1e9)));
            return yield* promise(() => userRow(conversation, "B2").count());
          }),
          (count) => count > 0,
          "60 seconds",
        );
        const row = userRow(conversation, "B2");
        yield* settled(
          promise(() => row.getByTestId("rewind-ui/position").innerText()),
          (position) => position === "2/2",
          "30 seconds",
        );
        yield* promise(() => row.getByTestId("rewind-ui/previous").click());
        yield* settled(
          promise(() => userRow(conversation, "B").getByTestId("rewind-ui/position").innerText()),
          (position) => position === "1/2",
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );
});
