import { expect, layer } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { fakeKeychainSource } from "../test/fake-keychain.ts";
import { fieldOf } from "../test/settings-fields.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { clientOn, FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

const key = "acme/settings-secret/token";
const typed = "lin_test_4711";
const second = "lin_test_4712";
const refused = "lin_test_4713";
const unsaved = "lin_test_4714";
const users = `
[plugins."@acme/settings-secret"]
enabled = true
`;

const entriesOf = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return (yield* fs.readDirectory(dir)).filter((name) => name.startsWith("entry-"));
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const holding = (dir: string, text: string) =>
  Effect.promise(async () => {
    const found = Bun.spawnSync(["grep", "-rlF", text, dir]);
    return found.stdout.toString().trim();
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("a secret on the Settings page of the desktop window", (it) => {
  it.effect(
    "is set, replaced, refused, removed and unreadable from the page, and no file of the home or the window holds its value",
    () =>
      Effect.gen(function* () {
        const picoHome = yield* picoHomeWith(users);
        const vault = yield* tempDir;
        yield* writeFile(
          `${picoHome.release}/plugins/settings/src/keychain.ts`,
          fakeKeychainSource,
        );
        const home = { ...picoHome, env: { ...picoHome.env, FAKE_KEYCHAIN: vault } };
        let daemon = yield* startDaemon(home);
        // One connection per call, so that a daemon that restarts leaves none open to fail the test.
        const asked = (action: string, input: Schema.Json = {}) =>
          Effect.scoped(Effect.flatMap(clientOn(home.home), (call) => call(action, input)));
        const rows = Effect.map(asked("pico/settings/secrets"), (outcome) =>
          outcome._tag === "Success" ? outcome.output : outcome,
        );

        // 1. Before any save.
        expect(yield* rows).toStrictEqual([
          expect.objectContaining({
            key,
            isSet: false,
            error: null,
            owner: "acme/settings-secret",
          }),
        ]);
        expect(yield* asked("acme/settings-secret/token")).toStrictEqual({
          _tag: "Success",
          output: null,
        });

        const userData = yield* tempDir;
        const window = yield* openApp(yield* BuiltApp, {
          userData,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Settings");
        const row = page.locator(`[data-setting="${key}"]`);
        const isSet = row.locator('[data-secret-state="set"]');
        const notSet = row.locator('[data-secret-state="not-set"]');
        const field = page.locator(`[data-field="secret:${key}"]`);
        const open = (name: string) =>
          promise(() => row.getByRole("button", { name: `${name} Linear API key` }).click());
        const save = promise(() =>
          page.getByRole("button", { name: "Save Linear API key" }).click(),
        );
        const answerOf = Effect.map(asked("acme/settings-secret/token"), (outcome) =>
          outcome._tag === "Success" ? outcome.output : outcome,
        );
        yield* promise(() => notSet.waitFor());

        // 6. While typing, the bar counts nothing of it.
        yield* open("Set");
        expect(yield* promise(() => field.getAttribute("type"))).toBe("password");
        yield* promise(() => field.fill(unsaved));
        expect(yield* promise(() => page.locator("[data-bar]").getAttribute("data-bar"))).toBe(
          "Clean",
        );
        yield* promise(() => page.keyboard.press("Escape"));
        yield* open("Set");
        expect(yield* promise(() => field.inputValue())).toBe("");
        yield* promise(() => field.fill(unsaved));
        yield* promise(() => page.reload());
        yield* promise(() => page.locator("[data-settings-ui]").waitFor());
        expect(yield* promise(() => field.count())).toBe(0);

        // 2. Set, then restart the daemon.
        yield* open("Set");
        yield* promise(() => field.fill(typed));
        yield* save;
        yield* promise(() => isSet.waitFor());
        expect(yield* answerOf).toBe(typed);
        expect(yield* entriesOf(vault)).toHaveLength(1);
        yield* daemon.stop;
        daemon = yield* startDaemon(home);
        expect(yield* answerOf).toBe(typed);

        // 3. Replace.
        yield* promise(() => page.reload());
        yield* promise(() => isSet.waitFor());
        yield* open("Replace");
        yield* promise(() => field.fill(second));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => isSet.waitFor());
        expect(yield* answerOf).toBe(second);

        // 7. A failed save keeps the row and the text, and shows the reason without the value.
        yield* writeFile(`${vault}/REFUSE_SET`, "");
        yield* open("Replace");
        yield* promise(() => field.fill(refused));
        yield* save;
        const reason = row.locator("[role=alert]");
        yield* promise(() => reason.getByText("the keychain refused the change").waitFor());
        expect(yield* promise(() => reason.innerText())).not.toContain(refused);
        expect(yield* promise(() => field.inputValue())).toBe(refused);
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => isSet.waitFor());
        expect(yield* answerOf).toBe(second);
        yield* Effect.promise(() => Bun.file(`${vault}/REFUSE_SET`).delete());

        // 4. Denied for a client.
        const denied = yield* asked("pico/settings/read-secret", { key });
        expect(denied).toMatchObject({ _tag: "Failure", code: "denied" });
        expect(Object.values(denied as Record<string, unknown>).join(" ")).not.toContain(second);

        // 3. Remove.
        yield* promise(() => row.getByRole("button", { name: "Remove Linear API key" }).click());
        yield* promise(() => notSet.waitFor());
        expect(yield* answerOf).toBeNull();
        expect(yield* entriesOf(vault)).toStrictEqual([]);

        // 8. With the keychain down, the row says so, settings still save, and Secret.get fails.
        yield* writeFile(`${vault}/DOWN`, "");
        yield* promise(() => page.reload());
        yield* promise(() => row.getByText("no secret service").waitFor());
        expect(yield* promise(() => row.innerText())).not.toContain("Not set");
        const retention = fieldOf(page, "pico/retention/executionsDays");
        yield* promise(() => retention.fill("31"));
        yield* promise(() => fieldOf(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        expect(yield* answerOf).toMatchObject({ _tag: "Failure" });

        // 5. Neither value is in the home, the window's storage or its data.
        const stored = yield* promise(() =>
          page.evaluate(() =>
            JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)]),
          ),
        );
        for (const value of [typed, second, refused, unsaved]) {
          expect(stored).not.toContain(value);
          expect(yield* holding(home.home, value)).toBe("");
          expect(yield* holding(userData, value)).toBe("");
        }
        expect(yield* readFile(`${home.home}/data/@usepico/settings/keychain-id`)).toMatch(
          /^[0-9a-f]{32}$/,
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows a secret that changed while pico was down once pico is back, without a reload",
    () =>
      Effect.gen(function* () {
        const picoHome = yield* picoHomeWith(users);
        const vault = yield* tempDir;
        yield* writeFile(
          `${picoHome.release}/plugins/settings/src/keychain.ts`,
          fakeKeychainSource,
        );
        const home = { ...picoHome, env: { ...picoHome.env, FAKE_KEYCHAIN: vault } };
        let daemon = yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Settings");
        const row = page.locator(`[data-setting="${key}"]`);
        const field = page.locator(`[data-field="secret:${key}"]`);
        yield* promise(() => row.locator('[data-secret-state="not-set"]').waitFor());
        yield* promise(() => row.getByRole("button", { name: "Set Linear API key" }).click());
        yield* promise(() => field.fill(typed));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => row.locator('[data-secret-state="set"]').waitFor());

        yield* daemon.stop;
        for (const name of yield* entriesOf(vault)) {
          yield* Effect.promise(() => Bun.file(`${vault}/${name}`).delete());
        }
        daemon = yield* startDaemon(home);
        yield* promise(() => row.locator('[data-secret-state="not-set"]').waitFor());
        expect(yield* promise(() => row.innerText())).not.toContain("Remove");
        yield* daemon.stop;
      }).pipe(Effect.scoped),
    240_000,
  );
});
