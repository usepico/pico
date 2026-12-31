import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { listOf, opened } from "../test/mentions-window.ts";
import { FirstParty, scriptOn } from "../test/pico.ts";

const orphan = "01KDVDNA006WS0A7AS7VS1T4N9";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the Sessions group of the list that @ opens, for a session in no workspace", (it) => {
  it.effect(
    "offers a session that has no workspace in the message field of another session",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened();
        const script = yield* scriptOn(home.home);
        yield* script("pico/loop/create", {
          id: orphan,
          cwd: "/tmp",
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/titles/set", { session: orphan, title: "Cache notes" });
        yield* promise(() => field.click());
        yield* promise(() => window.page.keyboard.type("@cache"));
        const list = yield* settled(
          listOf(window),
          (now) => now.options.includes("Cache notes"),
          "30 seconds",
        );
        expect(list.groups).toContain("Sessions");
        expect(list.options).toContain("Cache notes");
      }).pipe(Effect.scoped),
    300_000,
  );
});
