// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { at, held, picoDouble, session, settled, show, wait } from "../test/page.ts";
import { harbor, ids, lantern, now, seeded } from "../test/seeded.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "America/Vancouver");
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the History page", () => {
  it.effect(
    "asks a list again that failed once, so that children stay out of the roots and the archived marks come back, and keeps the marks it had while the list fails",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* pico.fails("pico/sessions/children", 1);
        yield* seeded(pico);
        const page = yield* show(pico);
        yield* wait("2 seconds");
        expect(page.titles()).not.toContain("A child session");

        yield* pico.fails("pico/loop/states", 1, true);
        yield* wait("500 millis");
        expect(page.rowOf("Review the cache change")?.textContent).toContain("Archived");
        yield* wait("1500 millis");
        expect(page.rowOf("Review the cache change")?.textContent).toContain("Archived");
        expect(page.titles()).toHaveLength(6);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on following a list whose first ask again fails, so that an archive elsewhere shows",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        expect(page.rowOf("Review the cache change")?.textContent).toContain("Archived");
        yield* pico.fails("pico/loop/states", 1, true);
        yield* wait("3 seconds");
        yield* pico.states([
          { session: ids.review, archived: false, lastMessage: at(2026, 12, 30, 10) },
        ]);
        yield* wait("3 seconds");
        expect(page.rowOf("Review the cache change")?.textContent).not.toContain("Archived");
      }).pipe(Effect.scoped),
  );

  it.effect("goes on following a list that fails again after it recovered", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      yield* seeded(pico);
      const page = yield* show(pico);
      yield* pico.fails("pico/loop/states", 0, true);
      yield* wait("3 seconds");
      yield* pico.states([
        { session: ids.review, archived: false, lastMessage: at(2026, 12, 30, 10) },
      ]);
      yield* wait("1 second");
      expect(page.rowOf("Review the cache change")?.textContent).not.toContain("Archived");
      yield* pico.fails("pico/loop/states", 0, true);
      yield* wait("3 seconds");
      yield* pico.states([
        { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
      ]);
      yield* wait("3 seconds");
      expect(page.rowOf("Review the cache change")?.textContent).toContain("Archived");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "searches the newest sessions about every second while messages keep coming, without waiting for them to stop",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.speed, seq: 12, snippet: "the cache drops", matches: [[4, 9]] },
        ];
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);
        for (let n = 0; n < 10; n += 1) {
          if (n === 2)
            pico.state.hits = [
              ...pico.state.hits,
              { session: ids.notes, seq: 30, snippet: "the cache again", matches: [[4, 9]] },
            ];
          yield* pico.states([
            { session: ids.speed, archived: false, lastMessage: now - 60_000 + n * 1000 },
            { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
            { session: ids.notes, archived: false, lastMessage: at(2026, 12, 22, 15) },
            { session: ids.plan, archived: false, lastMessage: at(2026, 11, 3, 9) },
            { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
            { session: ids.fresh, archived: false, lastMessage: null },
            { session: ids.child, archived: false, lastMessage: now - 60_000 },
          ]);
          yield* wait("500 millis");
        }
        expect(page.texts("li p")).toContain("the cache again");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "searches the sessions that joined meanwhile when a search that failed is asked again",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1500 millis");
        const joined = session(40);
        yield* pico.sessions([...Object.values(ids), joined]);
        yield* wait("1 second");
        pico.state.searchGate = () => Effect.void;
        yield* wait("2 seconds");
        const last = pico.state.searches.at(-1)?.["sessions"] as ReadonlyArray<string>;
        expect(last).toContain(joined);
      }).pipe(Effect.scoped),
  );

  it.effect("asks the list of sessions again when it fails, and lists them once it answers", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      yield* pico.fails("pico/transcript/sessions", 1);
      yield* seeded(pico);
      const page = yield* show(pico);
      yield* wait("3 seconds");
      expect(page.titles()).toHaveLength(6);
      expect(page.text()).not.toContain("could not be read");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "searches the messages again once pico is back after a search that failed while it was away, and says so until then",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.notes, seq: 30, snippet: "the release", matches: [[4, 11]] },
        ];
        pico.state.searchGate = () => Effect.fail({ _tag: "Offline", reason: "pico is away" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "release");
        yield* wait("2 seconds");
        expect(page.text()).toContain("Messages could not be searched");
        pico.state.searchGate = () => Effect.void;
        yield* wait("2 seconds");
        expect(page.text()).not.toContain("Messages could not be searched");
        expect(page.texts("li p")).toStrictEqual(["the release"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the snippets it showed when a search repeated for a new message fails, and says that it failed",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.speed, seq: 12, snippet: "the cache drops", matches: [[4, 9]] },
        ];
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        yield* pico.states([
          { session: ids.speed, archived: false, lastMessage: now - 60_000 },
          { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
          { session: ids.notes, archived: false, lastMessage: at(2026, 12, 22, 15) },
          { session: ids.plan, archived: false, lastMessage: at(2026, 11, 3, 9) },
          { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
          { session: ids.fresh, archived: false, lastMessage: null },
          { session: ids.child, archived: false, lastMessage: now - 60_000 },
        ]);
        yield* wait("1500 millis");
        expect(page.text()).toContain("Messages could not be searched: index is locked.");
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say that nothing matches when the message search failed and no title does",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "zebra");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual([]);
        expect(page.text()).toContain("Messages could not be searched: index is locked.");
        expect(page.text()).not.toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the session is gone when pico answers NoSession to an Unarchive, and counts Unchanged as done",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        const unarchive = (title: string) => page.one(`button[aria-label="Unarchive ${title}"]`);
        pico.state.archiveAnswer = { _tag: "NoSession" };
        yield* page.click(unarchive("Review the cache change"));
        expect(page.alerts()).toStrictEqual([
          'Could not unarchive "Review the cache change": the session no longer exists',
        ]);
        pico.state.archiveAnswer = { _tag: "Unchanged" };
        yield* page.click(unarchive("Compare map libraries"));
        expect(page.alerts()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the line of a failed Unarchive and the line that the search is under way in the bar that stays on top of the list",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const slow = yield* held;
        const page = yield* show(pico);
        const bar = () => page.one('[role="search"]');
        pico.state.archiveAnswer = { _tag: "NoSession" };
        yield* page.click(page.one('button[aria-label="Unarchive Review the cache change"]'));
        expect(bar()?.contains(page.one('[role="alert"]') ?? null)).toBe(true);
        pico.state.searchGate = () => slow.wait;
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        const status = page
          .all('[role="status"]')
          .find((each) => each.textContent === "Searching…");
        expect(bar()?.contains(status ?? null)).toBe(true);
        yield* slow.release;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens a row beside with Mod+Enter on its focused button, in the place of the open conversation with Enter alone",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        vi.stubGlobal("navigator", { platform: "MacIntel" });
        const page = yield* show(pico);
        const button = page.rowOf("Plan the move")?.querySelector<HTMLElement>("[data-open]");
        const press = (keys: Record<string, boolean>) =>
          Effect.suspend(() => {
            button?.dispatchEvent(
              new (globalThis as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent(
                "keydown",
                { key: "Enter", bubbles: true, cancelable: true, ...keys },
              ) as never,
            );
            return settled();
          });
        yield* press({ metaKey: true });
        yield* press({});
        expect(pico.state.opened.map(({ where }) => where)).toStrictEqual(["beside"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps offering the workspace that is chosen after it is archived with no session left",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        const select = page.one("select");
        yield* page.pick(select, `in:${harbor.id}`);
        yield* pico.workspaces([{ ...harbor, archived: true }, lantern]);
        yield* pico.membership(harbor.id, []);
        yield* settled();
        expect((select as unknown as HTMLSelectElement).value).toBe(`in:${harbor.id}`);
      }).pipe(Effect.scoped),
  );
});
