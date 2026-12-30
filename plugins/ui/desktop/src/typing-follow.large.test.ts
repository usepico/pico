import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, promise, settled, statusOf, textIn } from "../test/layout-window.ts";
import {
  betweenPico,
  chooseModel,
  newPage,
  pressNew,
  showSidebarTree,
  started,
  twoWorkspaces,
  typeMessage,
} from "../test/new-session.ts";
import { FirstParty, replyTo, scriptOn } from "../test/pico.ts";

const Ids = Schema.Array(Schema.Struct({ id: Schema.String }));
const letters = "abcdefghijklmnopqrstuvwxyz";

const idsOf = (home: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    return (yield* Effect.flatMap(
      script("pico/transcript/list", {}),
      Schema.decodeUnknownEffect(Ids),
    )).map(({ id }) => id);
  }).pipe(Effect.orDie, Effect.scoped);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the field of a draft whose session pico deleted", (it) => {
  for (const gap of [0, 30])
    it.effect(
      `keeps every letter typed while its tab follows the draft to a new id, with ${gap} ms between the keys`,
      () =>
        Effect.gen(function* () {
          const { home, script } = yield* twoWorkspaces;
          const window = yield* launch(home.home, yield* tempDir);
          const pico = yield* betweenPico(window);
          yield* showSidebarTree(window);
          yield* pico.hold("pico/transcript/sessions");
          for (let trial = 0; trial < 5; trial += 1) {
            yield* pressNew(window);
            if (trial === 0) yield* chooseModel(window, "fable");
            const known = yield* idsOf(home.home);
            yield* typeMessage(window, `first ${trial}`);
            yield* pico.cutAfter("pico/loop/create");
            yield* promise(() => newPage(window).field.press("Enter"));
            yield* promise(() => newPage(window).unsent.waitFor());
            yield* settled(statusOf(window), (status) => status === "Connected");
            const old = (yield* idsOf(home.home)).find((id) => !known.includes(id)) ?? "";
            yield* script("pico/loop/archive", { session: old, archived: true });
            yield* script("pico/loop/delete", { session: old });
            yield* typeMessage(window, `second ${trial}`);
            yield* promise(async () => {
              await newPage(window).field.press("Enter");
              await window.page.keyboard.type(letters, { delay: gap });
            });
            yield* promise(() =>
              started(window)
                .getByText(replyTo(`second ${trial}`))
                .waitFor({ timeout: 30_000 }),
            );
            yield* Effect.sleep("300 millis");
            expect(
              yield* promise(() =>
                textIn(started(window).getByRole("textbox", { name: "Message" })),
              ),
            ).toBe(letters);
          }
        }).pipe(Effect.scoped),
      600_000,
    );
});
