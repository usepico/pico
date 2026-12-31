import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import type { Hooks } from "../test/layout-page.ts";
import {
  launch,
  newSpace,
  openFromTree,
  panels,
  promise,
  settled,
  statusOf,
} from "../test/layout-window.ts";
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

// Records each state of the conversation the page shows: its status text and how many message fields
// it has, one entry for each change of either.
const watch = ({ page }: Window, session: string) =>
  promise(() =>
    page.evaluate((label) => {
      const log: Array<string> = [];
      Reflect.set(globalThis, "watched", log);
      const look = () => {
        const text =
          document.querySelector(`section[aria-label="${label}"]`)?.textContent?.trim() ?? "none";
        const fields = document.querySelectorAll('[role="textbox"], textarea').length;
        const state = `${text} | fields ${fields}`;
        if (log.at(-1) !== state) log.push(state);
      };
      look();
      new MutationObserver(look).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    }, `Session ${session}`),
  );

const watched = ({ page }: Window) =>
  promise(() => page.evaluate(() => [...(Reflect.get(globalThis, "watched") as Array<string>)]));

// Every row of every table of the device database but the one named, each column as text. The
// key-value table stores its values as BLOBs, so each column is cast before it is read.
const dump = (window: Window, except: string) =>
  promise(async () => {
    await window.page.waitForFunction(() => "hooks" in globalThis);
    return window.page.evaluate(async (skipped) => {
      const { hooks } = globalThis as Page;
      const tables = await hooks.query("SELECT name FROM sqlite_master WHERE type = 'table'");
      const rows: Array<string> = [];
      for (const { name } of tables as ReadonlyArray<{ readonly name: string }>) {
        if (name === skipped || name.startsWith("sqlite_")) continue;
        const columns = await hooks.query(`SELECT name FROM pragma_table_info('${name}')`);
        const casts = (columns as ReadonlyArray<{ readonly name: string }>)
          .map((column) => `CAST("${column.name}" AS TEXT) AS "${column.name}"`)
          .join(", ");
        rows.push(JSON.stringify(await hooks.query(`SELECT ${casts} FROM "${name}"`)));
      }
      return rows.join("\n");
    }, except);
  });

const title = "Violet lantern title";
const message = "violet lantern message";
const typed = "amber compass draft";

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

  it.effect(
    "says so in a window that opens again while pico is stopped, with no Loading and no message field when pico comes back, and the device holds nothing of the session",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script } = yield* homeWith([deleted]);
        const userData = yield* tempDir;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(home.home, userData);
            yield* openAll(window, [deleted]);
            yield* script("pico/titles/set", { session: deleted, title });
            yield* script("pico/loop/send", {
              session: deleted,
              id: "01KDVDNAZ9GMVY4WD7SY5WV0Z1",
              text: message,
            });
            yield* promise(() =>
              conversationOf(window, deleted).getByText(replyTo(message)).waitFor(),
            );
            yield* promise(() =>
              conversationOf(window, deleted).getByRole("textbox", { name: "Message" }).fill(typed),
            );
            // The device holds the title, the message and the unsent draft before the deletion.
            yield* settled(
              dump(window, "device_deleted"),
              (text) => [title, message, typed].every((each) => text.includes(each)),
              "30 seconds",
            );
            yield* remove(script, deleted);
            yield* promise(() =>
              conversationOf(window, deleted).getByText("This session was deleted.").waitFor(),
            );
            const saved = promise(() =>
              window.page.evaluate(() => (globalThis as Page).hooks.storedLayout()),
            );
            yield* settled(saved, (layout) => layout?.includes("Deleted session") === true);
            const kept = yield* settled(
              dump(window, "device_deleted"),
              (text) => [title, message, typed].every((each) => !text.includes(each)),
              "30 seconds",
            );
            expect(kept).not.toContain(`in ${deleted}`);
            yield* quit(window);
          }),
        );
        yield* daemon.stop;

        const again = yield* launch(home.home, userData);
        yield* watch(again, deleted);
        yield* settled(
          promise(() => conversationOf(again, deleted).innerText()),
          (text) => text === "This session was deleted.",
        );
        expect(
          yield* promise(() => again.page.getByRole("textbox", { name: "Message" }).count()),
        ).toBe(0);
        const before = (yield* watched(again)).length;
        yield* startDaemon(home);
        yield* settled(statusOf(again), (status) => status === "Connected", "30 seconds");
        yield* Effect.sleep("2 seconds");
        expect((yield* watched(again)).slice(before - 1)).toStrictEqual([
          "This session was deleted. | fields 0",
        ]);
        const left = yield* dump(again, "device_deleted");
        for (const text of [title, message, typed, `in ${deleted}`])
          expect(left).not.toContain(text);
      }).pipe(Effect.scoped),
    180_000,
  );
});
