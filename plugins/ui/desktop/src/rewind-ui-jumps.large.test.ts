// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";
import { conversationOf, openSession, startRewindHome, userRow } from "../test/rewind-home.ts";

const old = "olduniquehorizon";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a jump from a search hit to a message of an older version", (it) => {
  for (const mode of ["a conversation tab", "no tab of the session"] as const)
    it.effect(
      `turns to the version that holds the message, scrolls to its row and marks it: ${mode}`,
      () =>
        Effect.gen(function* () {
          const home = yield* startRewindHome();
          for (const text of ["A", old, "C"]) yield* home.turn(text);
          yield* openSession(home.window, home.session);
          const conversation = conversationOf(home.window);
          yield* promise(() => conversation.getByText("Reply to: C", { exact: true }).waitFor());
          for (const [from, to] of [
            [old, "miduniquehorizon"],
            ["miduniquehorizon", "newuniquehorizon"],
          ] as const) {
            yield* promise(() => userRow(conversation, from).getByTestId("rewind-ui/edit").click());
            yield* promise(() => home.window.page.getByTestId("composer-ui/edit-field").fill(to));
            yield* promise(() => home.window.page.getByTestId("composer-ui/edit-send").click());
            yield* promise(() =>
              conversation
                .getByText(`Reply to: ${to}`, { exact: true })
                .waitFor({ timeout: 30000 }),
            );
          }
          const target =
            mode === "a conversation tab"
              ? home.window
              : yield* launchWithBox(home.home.home, yield* tempDir);
          if (mode !== "a conversation tab")
            yield* settled(panels(target), (shown) => shown.length === 1);
          yield* press(target, mod("k"));
          yield* promise(() => boxOf(target).waitFor());
          yield* typeInBox(target, old);
          yield* settled(
            rowsOf(target),
            (rows) =>
              rows.some(
                (group) =>
                  group.group === "Messages" && group.rows.some((row) => row.text.includes(old)),
              ),
            "30 seconds",
          );
          yield* promise(() =>
            target.page.evaluate(() => {
              const marked: Array<string> = [];
              (window as unknown as { marked: Array<string> }).marked = marked;
              new MutationObserver((records) => {
                for (const record of records) {
                  const element =
                    record.target instanceof Element ? record.target : record.target.parentElement;
                  if (element?.hasAttribute("data-arrived")) marked.push(element.textContent ?? "");
                }
              }).observe(document, {
                subtree: true,
                attributes: true,
                attributeFilter: ["data-arrived"],
              });
            }),
          );
          yield* promise(() =>
            boxOf(target)
              .getByRole("option", { name: `${old} A`, exact: true })
              .click(),
          );
          const section = target.page.locator(`section[aria-label="Session ${home.session}"]`);
          yield* promise(() =>
            section
              .getByLabel("Conversation")
              .getByText(old, { exact: true })
              .waitFor({ timeout: 30000 }),
          );
          yield* promise(() =>
            target.page
              .waitForFunction(
                () =>
                  (window as unknown as { marked: Array<string> }).marked.some((text) =>
                    text.includes("olduniquehorizon"),
                  ),
                undefined,
                { timeout: 5000 },
              )
              .catch(() => undefined),
          );
          const marked = yield* promise(() =>
            target.page.evaluate(() => (window as unknown as { marked: Array<string> }).marked),
          );
          expect(marked.some((text) => text.includes(old))).toBe(true);
          expect(yield* promise(() => section.getByTestId("rewind-ui/position").innerText())).toBe(
            "1/3",
          );
        }).pipe(Effect.scoped),
      480_000,
    );
});
