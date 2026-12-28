// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { open, picoDouble, secret, setting, settled, wait } from "../test/settings-ui.ts";

const token = secret("me/linear", "token", "Linear API key");
const days = setting("me/linear", "days", "Days", Schema.Int, 90);
const typed = "lin_test_4711";

const mount = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const page = yield* open(pico.layer);
    yield* wait("1 second");
    return page;
  });

const withToken = (rest: Parameters<typeof secret>[3] = {}) => {
  const pico = picoDouble([days]);
  pico.state.secrets = [secret("me/linear", "token", "Linear API key", rest)];
  return pico;
};

type Page = Effect.Success<ReturnType<typeof mount>>;

describe("a secret on the Settings page", () => {
  beforeEach(() => {
    globalThis.sessionStorage.clear();
    globalThis.localStorage.clear();
  });

  it.effect(
    "goes from not set to editing to set, and applies at once without counting as a change",
    () =>
      Effect.gen(function* () {
        const pico = withToken();
        const page = yield* mount(pico);
        const row = () => page.one(`[data-setting="${token.key}"]`);
        expect(row()?.textContent).toContain("Not set");
        expect(page.field(`secret:${token.key}:remove`)).toBeUndefined();
        yield* page.click(page.field(`secret:${token.key}:open`));
        const input = page.field(`secret:${token.key}`) as HTMLInputElement;
        expect(input.getAttribute("type")).toBe("password");
        expect(input.getAttribute("autocomplete")).toBe("new-password");
        expect(page.field(`secret:${token.key}:save`)?.hasAttribute("disabled")).toBe(true);
        yield* page.type(input, typed);
        expect(page.field(`secret:${token.key}:save`)?.hasAttribute("disabled")).toBe(false);
        yield* page.type(page.field(days.key), "30");
        expect(page.bar()).toContain("1 unsaved change");
        yield* page.click(page.field("bar:review"));
        expect(page.texts('[aria-label="Unsaved changes"] li')).toHaveLength(1);
        expect(pico.state.secretSaves).toStrictEqual([]);
        yield* page.click(page.field(`secret:${token.key}:save`));
        expect(pico.state.secretSaves).toStrictEqual([{ key: token.key, value: typed }]);
        expect(row()?.textContent).toContain("Set");
        expect(row()?.textContent).not.toContain("Not set");
        expect(page.field(`secret:${token.key}`)).toBeUndefined();
        expect(page.field(`secret:${token.key}:open`)?.textContent).toBe("Replace");
        expect(pico.state.saves).toStrictEqual([]);
        expect(page.bar()).toContain("1 unsaved change");
        for (const store of [globalThis.sessionStorage, globalThis.localStorage])
          for (let at = 0; at < store.length; at++)
            expect(store.getItem(store.key(at) ?? "")).not.toContain(typed);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is replaced and removed from its own buttons, with the new text the only thing sent",
    () =>
      Effect.gen(function* () {
        const pico = withToken({ isSet: true });
        const page = yield* mount(pico);
        expect(page.field(`secret:${token.key}:open`)?.textContent).toBe("Replace");
        yield* page.click(page.field(`secret:${token.key}:open`));
        yield* page.type(page.field(`secret:${token.key}`), "lin_test_4712");
        yield* page.click(page.field(`secret:${token.key}:save`));
        yield* page.click(page.field(`secret:${token.key}:remove`));
        expect(pico.state.secretSaves).toStrictEqual([
          { key: token.key, value: "lin_test_4712" },
          { key: token.key, value: null },
        ]);
        expect(page.one(`[data-setting="${token.key}"]`)?.textContent).toContain("Not set");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "saves on Enter, cancels on Escape, and shows an empty field when opened again or after a reload",
    () =>
      Effect.gen(function* () {
        const pico = withToken();
        const page = yield* mount(pico);
        yield* page.click(page.field(`secret:${token.key}:open`));
        yield* page.type(page.field(`secret:${token.key}`), typed);
        yield* page.press(page.field(`secret:${token.key}`), { key: "Escape" });
        expect(page.field(`secret:${token.key}`)).toBeUndefined();
        expect(pico.state.secretSaves).toStrictEqual([]);
        yield* page.click(page.field(`secret:${token.key}:open`));
        expect((page.field(`secret:${token.key}`) as HTMLInputElement).value).toBe("");
        yield* page.type(page.field(`secret:${token.key}`), typed);
        const reloaded = yield* mount(pico);
        expect(reloaded.field(`secret:${token.key}`)).toBeUndefined();
        yield* page.press(page.field(`secret:${token.key}`), { key: "Enter" });
        expect(pico.state.secretSaves).toStrictEqual([{ key: token.key, value: typed }]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the earlier state, the reason and the typed text when a save fails", () =>
    Effect.gen(function* () {
      const pico = withToken();
      pico.state.secretSaveAnswer = () =>
        Effect.fail({ _tag: "Failed", message: "the keychain refused the change: locked" });
      const page = yield* mount(pico);
      yield* page.click(page.field(`secret:${token.key}:open`));
      yield* page.type(page.field(`secret:${token.key}`), typed);
      yield* page.click(page.field(`secret:${token.key}:save`));
      const row = page.one(`[data-setting="${token.key}"]`);
      expect(row?.textContent).toContain("the keychain refused the change: locked");
      expect((page.field(`secret:${token.key}`) as HTMLInputElement).value).toBe(typed);
      pico.state.secretSaveAnswer = () => Effect.succeed({});
      yield* page.click(page.field(`secret:${token.key}:save`));
      expect(page.one(`[data-setting="${token.key}"]`)?.textContent).toContain("Set");
      expect(pico.state.secretSaves).toHaveLength(2);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps text typed while a save is in flight, and writes nothing back after a cancel",
    () =>
      Effect.gen(function* () {
        const pico = withToken();
        const answer = yield* Deferred.make<void>();
        pico.state.secretSaveAnswer = () => Effect.as(Deferred.await(answer), {});
        const page = yield* mount(pico);
        yield* page.click(page.field(`secret:${token.key}:open`));
        yield* page.type(page.field(`secret:${token.key}`), typed);
        yield* page.click(page.field(`secret:${token.key}:save`));
        yield* page.type(page.field(`secret:${token.key}`), "lin_test_newer");
        yield* Deferred.succeed(answer, undefined);
        yield* settled();
        expect((page.field(`secret:${token.key}`) as HTMLInputElement).value).toBe(
          "lin_test_newer",
        );
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        expect(page.field(`secret:${token.key}`)).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an error on its row instead of not set, while the settings still show and save",
    () =>
      Effect.gen(function* () {
        const pico = withToken({ isSet: null, error: "the keychain could not be read: locked" });
        const page = yield* mount(pico);
        const row = page.one(`[data-setting="${token.key}"]`);
        expect(row?.textContent).toContain("the keychain could not be read: locked");
        expect(row?.textContent).not.toContain("Not set");
        yield* page.type(page.field(days.key), "30");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([{ set: { [days.key]: 30 }, reset: [] }]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the settings when the secrets cannot be listed at all", () =>
    Effect.gen(function* () {
      const pico = withToken();
      pico.state.secretsAnswer = () => Effect.fail({ _tag: "Failed", message: "no keychain" });
      const page = yield* mount(pico);
      expect(page.text()).toContain("The secrets could not be listed: no keychain");
      expect(page.field(days.key)).toBeDefined();
    }).pipe(Effect.scoped),
  );

  it.effect("is found by a search, and a plugin that has only secrets has its own section", () =>
    Effect.gen(function* () {
      const pico = picoDouble([days]);
      pico.state.secrets = [secret("me/other", "key", "Other key")];
      const page = yield* mount(pico);
      expect(page.texts("h2")).toStrictEqual(["me/linear", "me/other"]);
      yield* page.type(page.field("find"), "other key");
      expect(page.texts("h2")).toStrictEqual(["me/other"]);
      yield* page.type(page.field("find"), "nothing like it");
      expect(page.text()).toContain("No setting matches");
    }).pipe(Effect.scoped),
  );

  it.effect("is cancelled by Escape from its Save button too", () =>
    Effect.gen(function* () {
      const pico = withToken();
      const page = yield* mount(pico);
      yield* page.click(page.field(`secret:${token.key}:open`));
      yield* page.type(page.field(`secret:${token.key}`), typed);
      yield* page.press(page.field(`secret:${token.key}:save`), { key: "Escape" });
      expect(page.field(`secret:${token.key}`)).toBeUndefined();
      expect(pico.state.secretSaves).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lists the secrets when the page opens and when pico connects again, not on a timer",
    () =>
      Effect.gen(function* () {
        const pico = withToken();
        yield* mount(pico);
        const asks = () => pico.state.calls.get("pico/settings/secrets") ?? 0;
        expect(asks()).toBe(1);
        yield* wait("60 seconds");
        expect(asks()).toBe(1);
        yield* pico.reconnect;
        yield* wait("3 seconds");
        expect(asks()).toBe(2);
        yield* wait("60 seconds");
        expect(asks()).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect("shows a secret that another client changed once pico connects again", () =>
    Effect.gen(function* () {
      const pico = withToken();
      const page = yield* mount(pico);
      const row = () => page.one(`[data-setting="${token.key}"]`)?.textContent;
      expect(row()).toContain("Not set");
      pico.state.secrets = pico.state.secrets.map((each) => ({ ...each, isSet: true }));
      yield* wait("30 seconds");
      expect(row()).toContain("Not set");
      yield* pico.reconnect;
      yield* wait("2 seconds");
      expect(row()).not.toContain("Not set");
      expect(pico.state.calls.get("pico/settings/secrets")).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("does not list the secrets again for a save of a setting", () =>
    Effect.gen(function* () {
      const pico = withToken();
      const page = yield* mount(pico);
      yield* pico.savedElsewhere({ [days.key]: 30 });
      yield* wait("3 seconds");
      expect(pico.state.calls.get("pico/settings/secrets")).toBe(1);
      expect(page.field(days.key)).toBeDefined();
    }).pipe(Effect.scoped),
  );

  it.effect("asks again, apart, when the call failed, and never when a row is in error", () =>
    Effect.gen(function* () {
      const failing = withToken();
      failing.state.secretsAnswer = () => Effect.fail({ _tag: "Failed", message: "no keychain" });
      yield* mount(failing);
      yield* wait("60 seconds");
      const retried = failing.state.calls.get("pico/settings/secrets") ?? 0;
      expect(retried).toBeGreaterThan(3);
      expect(retried).toBeLessThanOrEqual(14);

      const unreadable = withToken({
        isSet: null,
        error: "the keychain could not be read: locked",
      });
      yield* mount(unreadable);
      yield* wait("60 seconds");
      expect(unreadable.state.calls.get("pico/settings/secrets")).toBe(1);
    }).pipe(Effect.scoped),
  );

  describe("a save that is answered late", () => {
    const open = (page: Page) => page.click(page.field(`secret:${token.key}:open`));
    const input = (page: Page) => page.field(`secret:${token.key}`) as HTMLInputElement | undefined;
    const saveOf = (page: Page) => page.field(`secret:${token.key}:save`);

    const held = (pico: ReturnType<typeof withToken>, count: number) =>
      Effect.gen(function* () {
        const answers = yield* Effect.forEach(Array.from({ length: count }), () =>
          Deferred.make<string>(),
        );
        let next = 0;
        pico.state.secretSaveAnswer = () =>
          Effect.gen(function* () {
            const outcome = yield* Deferred.await(answers[next++] as Deferred.Deferred<string>);
            if (outcome === "saved") return {};
            pico.state.secrets = pico.state.secrets.map((each) => ({ ...each, isSet: true }));
            return yield* Effect.fail({ _tag: "Failed", message: outcome } as const);
          });
        return answers;
      });

    it.effect("does not clear text typed after a cancel and reopen", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const [first] = yield* held(pico, 1);
        const page = yield* mount(pico);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        yield* open(page);
        yield* page.type(input(page), "lin_test_4712");
        yield* Deferred.succeed(first as Deferred.Deferred<string>, "saved");
        yield* settled();
        expect(input(page)?.value).toBe("lin_test_4712");
        expect(saveOf(page)?.hasAttribute("disabled")).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect("does not end a newer save, and ends only its own", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const [first, second] = yield* held(pico, 2);
        const page = yield* mount(pico);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        yield* open(page);
        yield* page.type(input(page), "lin_test_4712");
        yield* page.click(saveOf(page));
        yield* Deferred.succeed(first as Deferred.Deferred<string>, "saved");
        yield* settled();
        expect(input(page)?.value).toBe("lin_test_4712");
        expect(saveOf(page)?.hasAttribute("disabled")).toBe(true);
        yield* Deferred.succeed(second as Deferred.Deferred<string>, "saved");
        yield* settled();
        expect(input(page)).toBeUndefined();
      }).pipe(Effect.scoped),
    );

    it.effect("does not put its failure on a newer edit", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const [first] = yield* held(pico, 1);
        const page = yield* mount(pico);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        yield* open(page);
        yield* page.type(input(page), "lin_test_4712");
        yield* Deferred.succeed(first as Deferred.Deferred<string>, "the keychain is locked");
        yield* settled();
        const row = page.one(`[data-setting="${token.key}"]`);
        expect(row?.textContent).not.toContain("the keychain is locked");
        expect(input(page)?.value).toBe("lin_test_4712");
        expect(saveOf(page)?.hasAttribute("disabled")).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect("tells of its failure after a cancel, with what pico lists now", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const [first] = yield* held(pico, 1);
        const page = yield* mount(pico);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        expect(page.one(`[data-setting="${token.key}"]`)?.textContent).toContain("Not set");
        yield* Deferred.succeed(first as Deferred.Deferred<string>, "the keychain is locked");
        yield* settled();
        const text = page.one(`[data-setting="${token.key}"]`)?.textContent;
        expect(text).toContain("A change that was cancelled failed: the keychain is locked");
        expect(text).toContain("Set");
        expect(text).not.toContain("Not set");
      }).pipe(Effect.scoped),
    );

    it.effect("asks for the list again until it answers when the list after a save failed", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const page = yield* mount(pico);
        let refusals = 3;
        pico.state.secretsAnswer = () =>
          refusals-- > 0
            ? Effect.fail({ _tag: "Failed", message: "no keychain" })
            : Effect.succeed(pico.state.secrets);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* settled();
        yield* wait("30 seconds");
        const row = page.one(`[data-setting="${token.key}"]`);
        expect(row?.textContent).not.toContain("Not set");
        expect(page.field(`secret:${token.key}:remove`)).toBeDefined();
        expect(refusals).toBe(-1);
      }).pipe(Effect.scoped),
    );

    it.effect("asks for the list again too when the save failed and the list after it did", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const [first] = yield* held(pico, 1);
        const page = yield* mount(pico);
        let refusals = 2;
        pico.state.secretsAnswer = () =>
          refusals-- > 0
            ? Effect.fail({ _tag: "Failed", message: "no keychain" })
            : Effect.succeed(pico.state.secrets);
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        yield* Deferred.succeed(first as Deferred.Deferred<string>, "the keychain is locked");
        yield* settled();
        yield* wait("30 seconds");
        yield* page.click(page.field(`secret:${token.key}:cancel`));
        expect(page.one(`[data-setting="${token.key}"]`)?.textContent).not.toContain("Not set");
        expect(page.field(`secret:${token.key}:remove`)).toBeDefined();
        expect(refusals).toBe(-1);
      }).pipe(Effect.scoped),
    );

    it.effect("is not overwritten by a list that was asked for before the save", () =>
      Effect.gen(function* () {
        const pico = withToken();
        const slow = yield* Deferred.make<void>();
        const page = yield* mount(pico);
        let asked = 0;
        pico.state.secretsAnswer = () =>
          Effect.suspend(() => {
            const before = pico.state.secrets.map((each) => ({ ...each }));
            return asked++ === 0
              ? Effect.as(Deferred.await(slow), before)
              : Effect.succeed(pico.state.secrets);
          });
        yield* pico.reconnect;
        yield* wait("3 seconds");
        yield* open(page);
        yield* page.type(input(page), typed);
        yield* page.click(saveOf(page));
        expect(page.one(`[data-setting="${token.key}"]`)?.textContent).not.toContain("Not set");
        yield* Deferred.succeed(slow, undefined);
        yield* settled();
        expect(page.one(`[data-setting="${token.key}"]`)?.textContent).not.toContain("Not set");
      }).pipe(Effect.scoped),
    );
  });
});
