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
import { FirstParty, replyTo } from "../test/pico.ts";

const Ids = Schema.Array(Schema.Struct({ id: Schema.String }));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the field of a draft whose session pico deleted", (it) => {
  it.effect(
    "is the same field after the draft got a new session, with its caret and its undo",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pico.hold("pico/transcript/sessions");
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "first");
        yield* pico.cutAfter("pico/loop/create");
        yield* promise(() => newPage(window).field.press("Enter"));
        yield* promise(() => newPage(window).unsent.waitFor());
        yield* settled(statusOf(window), (status) => status === "Connected");
        const [made] = yield* Effect.flatMap(
          script("pico/transcript/list", {}),
          Schema.decodeUnknownEffect(Ids),
        );
        const old = made?.id ?? "";
        yield* script("pico/loop/archive", { session: old, archived: true });
        yield* script("pico/loop/delete", { session: old });

        // The create of the new id is held, so the text is typed before the move ends.
        yield* typeMessage(window, "second");
        yield* pico.hold("pico/loop/create");
        yield* pico.hold("pico/workspaces/open");
        yield* promise(async () => {
          await window.page.evaluate(() => {
            Object.assign(globalThis, {
              field: document.querySelector('[data-testid="composer-ui/field"]'),
            });
          });
          await newPage(window).field.press("Enter");
          await window.page.keyboard.type("one two");
          for (let count = 0; count < 4; count++) await window.page.keyboard.press("ArrowLeft");
        });
        yield* pico.release;
        yield* promise(() => started(window).getByText(replyTo("second")).waitFor());
        const field = started(window).getByTestId("composer-ui/field");
        const same = yield* promise(() =>
          window.page.evaluate(
            () =>
              (globalThis as unknown as { field: Element }).field ===
              document.querySelector('[data-testid="composer-ui/field"]'),
          ),
        );
        yield* promise(() => window.page.keyboard.type("X"));
        const typed = yield* promise(() => textIn(field));
        yield* promise(async () => {
          await window.page.keyboard.press("ControlOrMeta+z");
          await window.page.keyboard.press("ControlOrMeta+z");
        });
        expect({ same, typed, undone: yield* promise(() => textIn(field)) }).toStrictEqual({
          same: true,
          typed: "oneX two",
          undone: "",
        });
      }).pipe(Effect.scoped),
    180_000,
  );
});
