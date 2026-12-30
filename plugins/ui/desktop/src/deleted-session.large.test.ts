import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import type { Hooks } from "../test/layout-page.ts";
import { launch, newSpace, openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import {
  FirstParty,
  paletteOff,
  picoHomeWith,
  replyTo,
  scriptOn,
  startDaemon,
} from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T4S${n}`;
const [deleted, online, archived, never, stand] = [id(1), id(2), id(3), id(4), id(5)] as const;

const Spawned = Schema.Struct({ session: Schema.String });

type Page = typeof globalThis & { readonly hooks: Hooks };

const stored = ({ page }: Window) =>
  promise(async () => {
    // The page sets its hooks once the device database is open.
    await page.waitForFunction(() => "hooks" in globalThis);
    return page.evaluate(() => (globalThis as Page).hooks.storedSessions());
  });

const storedIds = (window: Window) =>
  Effect.map(stored(window), (held) => held.map((each) => each.split(" ")[0]));

const conversationOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"]`);

const homeWith = (sessions: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(paletteOff);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    for (const [at, session] of sessions.entries()) {
      yield* script("pico/loop/create", { id: session, cwd: project, model });
      yield* script("pico/loop/send", {
        session,
        id: `01KDVDNAZ9GMVY4WD7SY5WV00${at}`,
        text: `in ${session}`,
      });
      yield* script("pico/workspaces/open", { workspace, session });
    }
    return { home, daemon, script, project };
  });

// Opens each session in a Space of its own, as a click in one Space puts it in the last one's place.
const openAll = (window: Window, sessions: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    for (const [at, session] of sessions.entries()) {
      if (at > 0) yield* newSpace(window);
      yield* openFromTree(window, session);
      yield* promise(() =>
        conversationOf(window, session)
          .getByText(replyTo(`in ${session}`))
          .waitFor({ timeout: 15_000 }),
      );
    }
  });

const remove = (script: Effect.Success<ReturnType<typeof homeWith>>["script"], session: string) =>
  Effect.andThen(
    script("pico/loop/archive", { session, archived: true }),
    script("pico/loop/delete", { session }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a session deleted in pico", (it) => {
  it.effect(
    "leaves the device database of the desktop window as it is deleted, or with its child session once the window starts again when it was closed, while an archived session and those of another home stay",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, project } = yield* homeWith([
          deleted,
          online,
          archived,
          never,
          stand,
        ]);
        const child = (yield* Schema.decodeUnknownEffect(Spawned)(
          yield* script("pico/sessions/spawn", { prompt: "help", cwd: project, session: deleted }),
        ).pipe(Effect.orDie)).session;
        const other = yield* homeWith([id(9)]);
        const userData = yield* tempDir;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(other.home.home, userData);
            yield* openAll(window, [id(9)]);
            yield* quit(window);
          }),
        );

        const window = yield* launch(home.home, userData);
        yield* openAll(window, [deleted, archived, stand, online]);
        yield* script("pico/loop/archive", { session: archived, archived: true });
        const before = [deleted, online, archived, stand, id(9)];
        yield* settled(storedIds(window), (held) => held.length === before.length);
        expect(yield* storedIds(window)).toStrictEqual(before);

        yield* remove(script, never);
        yield* remove(script, online);
        yield* promise(() =>
          conversationOf(window, online).getByText("This session was deleted.").waitFor(),
        );
        expect(yield* promise(() => conversationOf(window, online).innerText())).toBe(
          "This session was deleted.",
        );
        const saved = promise(() =>
          window.page.evaluate(() => (globalThis as Page).hooks.storedLayout()),
        );
        yield* settled(saved, (layout) => layout?.includes("Deleted session") === true);
        const layout = yield* saved;
        expect(
          [archived, online].map((session) => layout?.includes(`in ${session}`)),
        ).toStrictEqual([true, false]);
        expect(yield* storedIds(window)).toStrictEqual([deleted, archived, stand, id(9)]);

        // The session list leaves a child out, so its tab takes the place of one the layout holds.
        yield* promise(() =>
          window.page.evaluate(
            async ([from, to]) => {
              const { hooks } = globalThis as Page;
              const layout = await hooks.storedLayout();
              await hooks.setStoredLayout((layout ?? "").replaceAll(from, to));
            },
            [stand, child] as const,
          ),
        );
        yield* promise(() => window.page.reload());
        yield* settled(storedIds(window), (held) => held.includes(child));
        yield* quit(window);

        yield* remove(script, deleted);
        yield* daemon.stop;
        yield* startDaemon(home);
        const again = yield* launch(home.home, userData);
        yield* settled(storedIds(again), (held) => !held.includes(deleted));
        expect(yield* storedIds(again)).toStrictEqual([archived, stand, id(9)]);
        // The tabs of the two sessions and of the child, which the layout kept.
        const lines = again.page.getByText("This session was deleted.");
        yield* settled(
          promise(() => lines.count()),
          (count) => count === 3,
        );
        expect(yield* promise(() => again.page.getByText("could not be loaded").count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
