import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { fieldValue, promise, settled } from "../test/layout-window.ts";
import { FirstParty, replyTo } from "../test/pico.ts";
import {
  conversationOf,
  fieldIsFocused,
  fieldOf,
  lastRequest,
  openSession,
  shownRows,
  startRewindHome,
  userRow,
} from "../test/rewind-home.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("editing an earlier message in the desktop window", (it) => {
  it.effect(
    "puts a message in the field on Edit and dims it and what follows with nothing written, gives back the field on Cancel, and on Send writes the rewind and the new message once",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, turn } = yield* startRewindHome();
        const { page } = window;
        const a = yield* turn("A");
        const b = yield* turn("B");
        yield* turn("C");
        yield* openSession(window);
        const conversation = conversationOf(window);
        const field = fieldOf(window);
        const before = yield* entries;
        yield* settled(
          shownRows(conversation),
          (rows) => rows.filter((row) => row.startsWith("user")).length === 3,
        );

        yield* promise(() => userRow(conversation, "B").hover());
        const edit = userRow(conversation, "B").getByTestId("rewind-ui/edit");
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        expect(yield* fieldIsFocused(window)).toBe(true);
        expect(yield* shownRows(conversation)).toStrictEqual([
          "user: A",
          `assistant: ${replyTo("A")}`,
          "user (dimmed): B",
          `assistant (dimmed): ${replyTo("B")}`,
          "user (dimmed): C",
          `assistant (dimmed): ${replyTo("C")}`,
        ]);
        const bar = page.getByTestId("rewind-ui/editing");
        yield* promise(() => bar.waitFor());
        expect(yield* promise(() => bar.innerText())).toContain("Editing an earlier message");
        expect(yield* promise(() => bar.innerText())).toContain(
          "Files changed since then stay as they are.",
        );
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => bar.getByRole("button", { name: "Cancel" }).click());
        yield* settled(
          promise(() => bar.count()),
          (count) => count === 0,
        );
        expect((yield* shownRows(conversation)).some((row) => row.includes("dimmed"))).toBe(false);
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("half a thought"));
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => bar.getByRole("button", { name: "Cancel" }).click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "half a thought",
        );
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("B2")}`,
        );
        expect(yield* shownRows(conversation)).toStrictEqual([
          "user: A",
          `assistant: ${replyTo("A")}`,
          "user: B2",
          `assistant: ${replyTo("B2")}`,
        ]);
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "half a thought",
        );
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind").map(({ data }) => data)).toStrictEqual(
          [{ input: b }],
        );
        expect(
          after.filter(({ kind, data }) => kind === "input" && data.text === "B2"),
        ).toHaveLength(1);
        expect(lastRequest(home.requests)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "B2"],
        ]);
        expect(a).toBeLessThan(b);
        expect(yield* fieldValue(field)).toBe("half a thought");
      }).pipe(Effect.scoped),
    300_000,
  );
});
