import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeMention } from "@usepico/mentions/api";
import { a, conversation, inputsOf, open } from "../test/drafts.ts";
import { BuiltApp, envWith, openApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";
import { tempDir } from "@usepico/kernel/testing";
import { writeFile } from "@usepico/ui-page/testing";
import {
  skillMarker,
  requestTextOf,
  enabled,
  opened,
  shapeOf,
  listOf,
  shown,
} from "../test/mentions-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("typing @ in the message field of the desktop window", (it) => {
  it.effect(
    "lists the group of a user plugin, expands its mention in the model's request, and with the plugin off leaves the old chip readable and the group gone",
    () =>
      Effect.gen(function* () {
        const toml = enabled("@acme/tickets-ui");
        const { home, daemon, window, field, userData, section } = yield* opened(toml);
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@T-101"));
        const list = yield* shown(window, 1);
        expect(list.groups).toStrictEqual(["Tickets"]);
        expect(list.options).toStrictEqual(["T-101 Dock lights flicker"]);
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => page.keyboard.type("is blocking"));
        yield* promise(() => page.keyboard.press("Enter"));
        const marker = writeMention({
          label: "T-101 Dock lights flicker",
          type: "acme/tickets-ui/ticket",
          id: "T-101",
        });
        expect(
          (yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1))[0],
        ).toBe(`${marker} is blocking +0`);
        expect(
          (yield* settled(
            Effect.sync(() => home.requests.map(({ body }) => requestTextOf(body))),
            (texts) => texts.some((text) => text.includes("<mention")),
          )).at(-1),
        ).toBe(
          `@T-101 Dock lights flicker is blocking\n\n<mention name="@T-101 Dock lights flicker" type="acme/tickets-ui/ticket">\nhttps://tickets.example.com/T-101\n</mention>`,
        );
        yield* quit(window);
        yield* daemon.stop;
        yield* writeFile(`${home.home}/user/pico.toml`, enabled("@acme/tickets-ui", false));
        yield* startDaemon(home);
        const again = yield* openApp(yield* BuiltApp, {
          userData,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* open(again, a);
        const row = conversation(again, a).section.getByLabel("User").locator("[data-mention]");
        yield* promise(() => row.waitFor());
        expect(yield* promise(() => row.getAttribute("aria-label"))).toBe(
          "T-101 Dock lights flicker",
        );
        yield* promise(() => conversation(again, a).field.click());
        yield* promise(() => again.page.keyboard.type("@"));
        expect((yield* shown(again, 7)).groups).toStrictEqual([
          "Skills",
          "Sessions",
          "Automations",
        ]);
        expect(section).toBeDefined();
        yield* quit(again);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "skips a source that throws or dies, a popup that throws and a handler that throws, each with a warning that names its plugin, and the field stays usable",
    () =>
      Effect.gen(function* () {
        const { home, window, field, problems } = yield* opened(
          enabled("@acme/crashing-mentions-ui"),
        );
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* shown(window, 1);
        const list = yield* listOf(window);
        expect(list.text).toContain("kelp-notes");
        expect(list.text).toContain("Throws could not be searched.");
        expect(list.text).toContain("Dies could not be searched.");
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => page.keyboard.press("ControlOrMeta+a"));
        yield* promise(() => page.keyboard.type("still works"));
        yield* promise(() => page.keyboard.press("Enter"));
        expect(
          yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1),
        ).toStrictEqual(["still works +0"]);
        const named = problems.filter((each) => each.includes("acme/crashing-mentions-ui"));
        expect(named.join("\n")).toMatch(
          /the search threw[^]*the stream died|the stream died[^]*the search threw/u,
        );
        expect(named.join("\n")).toMatch(/the popup threw/u);
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "treats @ as a plain character with pico/mentions-ui off, and still draws the chips of a pasted marker in the field and the row",
    () =>
      Effect.gen(function* () {
        const { home, window, field, section } = yield* opened(
          enabled("@usepico/mentions-ui", false),
        );
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* Effect.sleep("500 millis");
        expect((yield* listOf(window)).text).toBeNull();
        expect(yield* shapeOf(field)).toBe("@kelp");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1);
        const pasted = skillMarker(home.dir, "kelp-notes");
        yield* promise(() =>
          field.evaluate((element, text) => {
            const data = new DataTransfer();
            data.setData("text/plain", text);
            element.dispatchEvent(
              new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
            );
          }, pasted),
        );
        expect(yield* settled(shapeOf(field), (text) => text === "[kelp-notes]")).toBe(
          "[kelp-notes]",
        );
        yield* promise(() => page.keyboard.press("Enter"));
        const rows = section.getByLabel("User").locator("[data-mention]");
        yield* promise(() => rows.waitFor());
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["@kelp +0", `${pasted} +0`]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );
});
