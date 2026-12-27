import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { attach, kept } from "../test/drafts.ts";
import { BuiltApp } from "../test/electron.ts";
import { click, launch, promise, settled, statusOf } from "../test/layout-window.ts";
import {
  betweenPico,
  chooseModel,
  newPage,
  pressNew,
  sessionsOf,
  showSidebarTree,
  started,
  tabTitles,
  twoWorkspaces,
  typeMessage,
  unsentLines,
} from "../test/new-session.ts";
import { FirstParty, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const Ids = Schema.Array(Schema.Struct({ id: Schema.String }));
const Of = Schema.NullOr(Schema.Struct({ name: Schema.String }));

const idsOf = (home: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    return (yield* Effect.flatMap(
      script("pico/transcript/list", {}),
      Schema.decodeUnknownEffect(Ids),
    )).map(({ id }) => id);
  }).pipe(Effect.orDie, Effect.scoped);

const model = { provider: "anthropic", model: "claude-fable-5" };
const first = "01KDVDNA006WS0A7AS7VS1T4S1";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the id of a deleted session in a real pico", (it) => {
  it.effect(
    "is answered Deleted by pico/transcript/create and pico/loop/create, before and after a restart, with no entry written and no session listed",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, demo } = yield* twoWorkspaces;
        const create = (action: string) =>
          script(action, { id: first, cwd: home.dir, model }).pipe(
            Effect.map((answer) => (answer as { readonly _tag: string })._tag),
          );
        const made = [yield* create("pico/loop/create"), yield* create("pico/loop/create")];
        yield* script("pico/workspaces/open", { workspace: demo, session: first });
        yield* script("pico/loop/archive", { session: first, archived: true });
        yield* script("pico/loop/delete", { session: first });
        const answers = () =>
          Effect.gen(function* () {
            const listed = yield* idsOf(home.home);
            const entries = yield* script("pico/transcript/read", { session: first });
            return {
              loop: yield* create("pico/loop/create"),
              transcript: (yield* script("pico/transcript/create", {
                id: first,
                cwd: home.dir,
              }) as Effect.Effect<{ readonly _tag: string }>)._tag,
              open: (
                (yield* script("pico/workspaces/open", { workspace: demo, session: first })) as {
                  readonly _tag: string;
                }
              )._tag,
              listed,
              entries: (entries as { readonly entries: ReadonlyArray<unknown> }).entries,
            };
          });
        const wanted = {
          loop: "Deleted",
          transcript: "Deleted",
          open: "SessionDeleted",
          listed: [],
          entries: [],
        };
        expect(made).toStrictEqual(["Created", "Exists"]);
        expect(yield* answers()).toStrictEqual(wanted);

        yield* daemon.stop;
        yield* startDaemon(home);
        const after = yield* scriptOn(home.home);
        expect(
          (
            (yield* after("pico/transcript/create", { id: first, cwd: home.dir })) as {
              readonly _tag: string;
            }
          )._tag,
        ).toBe("Deleted");
        expect(yield* idsOf(home.home)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends a draft whose session another window deleted after pico made it, and only on a Retry, as one message of a new session, in the same tab, with its image, model and workspace, and nothing is left under the old id",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* typeMessage(window, "hello");
        const tabs = yield* tabTitles(window);
        // The window never hears that pico made the session: a session it knew would go with its draft.
        yield* pico.hold("pico/transcript/sessions");
        yield* pico.cutAfter("pico/loop/create");
        yield* promise(() => newPage(window).send.click());
        yield* promise(() => newPage(window).unsent.waitFor());
        yield* settled(statusOf(window), (status) => status === "Connected");

        const [old] = yield* idsOf(home.home);
        expect(old).toBeDefined();
        yield* script("pico/loop/archive", { session: old ?? "", archived: true });
        yield* script("pico/loop/delete", { session: old ?? "" });
        expect(yield* idsOf(home.home)).toStrictEqual([]);

        // Nothing sends it again by itself: not a reconnect, and not a reload.
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* promise(() => window.page.reload());
        yield* settled(
          promise(() => newPage(window).unsent.count()),
          (shown) => shown > 0,
        );
        yield* Effect.sleep("3 seconds");
        expect(yield* idsOf(home.home)).toStrictEqual([]);
        expect(home.requests).toHaveLength(0);
        const again = yield* scriptOn(home.home);

        yield* pico.release;
        yield* click(newPage(window).unsent, "Retry");
        yield* promise(() => started(window).getByText(replyTo("hello")).waitFor());
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
        expect(yield* sessionsOf(home.home)).toStrictEqual(["demo | claude-fable-5 | hello +1"]);
        const [fresh] = yield* idsOf(home.home);
        expect(fresh).not.toBe(old);
        expect(
          yield* Effect.flatMap(
            again("pico/workspaces/of", { session: old ?? "" }),
            Schema.decodeUnknownEffect(Of),
          ).pipe(Effect.orDie),
        ).toBeNull();
        expect((yield* tabTitles(window)).toSorted()).toStrictEqual(tabs.toSorted());
        const text = yield* promise(() => window.page.locator("body").innerText());
        expect(text.toLowerCase()).not.toMatch(/deleted|new id|as a new session/u);
        expect(yield* unsentLines(window).pipe(Effect.orElseSucceed(() => []))).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
